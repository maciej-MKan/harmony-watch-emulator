cmake_minimum_required(VERSION 3.20)
project(hwemu_engine C CXX)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE RelWithDebInfo)
endif()
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_EXTENSIONS ON)
option(HWEMU_SANITIZE "Build with ASan and UBSan" OFF)
if(HWEMU_SANITIZE)
  # Pominięte, bo nieszkodliwe na x86-64: bufor czcionek w ui_lite trzyma wskaźniki pod adresami
  # podzielnymi przez 4, JerryScript woła memcpy(…, NULL, 0),
  # arytmetyka stałoprzecinkowa przesuwa liczby ujemne (GCC to definiuje). Każde inne zgłoszenie kończy proces.
  add_compile_options(-fsanitize=address,undefined -fno-sanitize=alignment,nonnull-attribute,shift-base
    -fno-sanitize-recover=undefined -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
endif()

set(TP ${CMAKE_CURRENT_SOURCE_DIR}/../third_party)
if(NOT EXISTS ${TP}/ace_engine_lite/frameworks)
  message(FATAL_ERROR "Missing upstream sources, run scripts/fetch-deps.sh first")
endif()

# --- biblioteki obrazów i czcionek, statycznie, żeby binarka działała na każdym distro ---
include(ExternalProject)
set(EP ${CMAKE_BINARY_DIR}/prefix)
file(MAKE_DIRECTORY ${EP}/include ${EP}/include/freetype2)
set(EP_ARGS -DCMAKE_INSTALL_PREFIX=${EP} -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_PREFIX_PATH=${EP}
            -DCMAKE_BUILD_TYPE=Release -DCMAKE_POSITION_INDEPENDENT_CODE=ON
            -DCMAKE_C_COMPILER=${CMAKE_C_COMPILER} -DCMAKE_MAKE_PROGRAM=${CMAKE_MAKE_PROGRAM} -DCMAKE_POLICY_VERSION_MINIMUM=3.5)
function(ep name url hash)
  cmake_parse_arguments(A "" "" "DEPENDS;ARGS;LIBS" ${ARGN})
  ExternalProject_Add(${name}_ep URL ${url} URL_HASH SHA256=${hash} DOWNLOAD_EXTRACT_TIMESTAMP ON
    DEPENDS ${A_DEPENDS} CMAKE_ARGS ${EP_ARGS} ${A_ARGS} BUILD_BYPRODUCTS ${A_LIBS}
    LOG_DOWNLOAD ON LOG_CONFIGURE ON LOG_BUILD ON LOG_INSTALL ON LOG_OUTPUT_ON_FAILURE ON)
endfunction()
ep(zlib https://github.com/madler/zlib/releases/download/v1.3.1/zlib-1.3.1.tar.gz
   9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23
   ARGS -DZLIB_BUILD_EXAMPLES=OFF LIBS ${EP}/lib/libz.a)
ep(png https://github.com/pnggroup/libpng/archive/refs/tags/v1.6.50.tar.gz
   71158e53cfdf2877bc99bcab33641d78df3f48e6e0daad030afe9cb8c031aa46
   DEPENDS zlib_ep LIBS ${EP}/lib/libpng16.a
   ARGS -DPNG_SHARED=OFF -DPNG_TESTS=OFF -DPNG_TOOLS=OFF -DZLIB_LIBRARY=${EP}/lib/libz.a -DZLIB_INCLUDE_DIR=${EP}/include)
ep(jpeg https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.1.2/libjpeg-turbo-3.1.2.tar.gz
   8f0012234b464ce50890c490f18194f913a7b1f4e6a03d6644179fa0f867d0cf
   ARGS -DENABLE_SHARED=OFF -DWITH_SIMD=OFF -DWITH_TURBOJPEG=OFF LIBS ${EP}/lib/libjpeg.a)
ep(freetype https://github.com/freetype/freetype/archive/refs/tags/VER-2-13-3.tar.gz
   bc5c898e4756d373e0d991bab053036c5eb2aa7c0d5c67e8662ddc6da40c4103
   ARGS -DFT_DISABLE_ZLIB=ON -DFT_DISABLE_BZIP2=ON -DFT_DISABLE_PNG=ON -DFT_DISABLE_HARFBUZZ=ON -DFT_DISABLE_BROTLI=ON
   LIBS ${EP}/lib/libfreetype.a)

# --- JerryScript: te same przełączniki co engine.gni upstreamu ---
set(JP ${TP}/jerryscript/jerry-port/default)
file(GLOB_RECURSE JERRY_SRC ${TP}/jerryscript/jerry-core/*.c ${TP}/jerryscript/jerry-ext/handle-scope/*.c
     ${TP}/jerryscript/jerry-ext/common/*.c ${TP}/jerryscript/jerry-ext/handler/*.c ${TP}/jerryscript/jerry-ext/arg/*.c ${TP}/jerryscript/jerry-ext/debugger/*.c)
list(APPEND JERRY_SRC ${JP}/default-date.c ${JP}/default-external-context.c ${JP}/default-fatal.c ${JP}/default-io.c
     ${JP}/default-module.c ${JP}/default-debugger.c)
add_library(jerry STATIC ${JERRY_SRC})
file(GLOB_RECURSE JERRY_HDRS ${TP}/jerryscript/jerry-core/*.h)
set(JERRY_DIRS ${TP}/jerryscript ${TP}/jerryscript/jerry-core)
foreach(h ${JERRY_HDRS})
  get_filename_component(d ${h} DIRECTORY)
  list(APPEND JERRY_DIRS ${d})
endforeach()
list(REMOVE_DUPLICATES JERRY_DIRS)
target_include_directories(jerry PRIVATE ${JERRY_DIRS} ${TP}/jerryscript/jerry-ext/common
  PUBLIC ${TP}/jerryscript/jerry-core/include ${TP}/jerryscript/jerry-ext/include
         ${TP}/jerryscript/jerry-ext/include/jerryscript-ext ${TP}/jerryscript/jerry-port/default/include)
target_compile_definitions(jerry PRIVATE JERRY_COMMIT_HASH="hwemu" JERRY_NDEBUG
  HWEMU=1 JERRY_FUNCTION_NAME JERRY_FUNCTION_BACKTRACE JERRY_REF_TRACKER JERRY_HEAPDUMP
  JERRY_EXTERNAL_CONTEXT=1 JERRY_CPOINTER_32_BIT=0 JERRY_DEBUGGER=0 JERRY_LINE_INFO=1
  JERRY_ERROR_MESSAGES=1 JERRY_SNAPSHOT_EXEC=1 JERRY_SNAPSHOT_SAVE=1 JERRY_VM_EXEC_STOP=1
  JERRY_ES2015=1 JERRY_ES2015_BUILTIN_TYPEDARRAY=1 JERRY_ES2015_BUILTIN_SET=1 JERRY_ES2015_BUILTIN_PROMISE=1
  JERRY_ES2015_BUILTIN_PROXY=1 JERRY_ES2015_MODULE_SYSTEM=1 JERRY_ES2015_BUILTIN_MAP=1
  JERRY_ES2015_BUILTIN_WEAKMAP=0 JERRY_ES2015_BUILTIN_WEAKSET=0 JERRY_ES2015_BUILTIN_DATAVIEW=0
  JERRY_ES2015_BUILTIN_REFLECT=0 INPUTJS_BUFFER_SIZE=1048576 SNAPSHOT_BUFFER_SIZE=1048576
  BMS_TASK_HEAP_SIZE=512 JS_TASK_HEAP_SIZE=512)
target_compile_options(jerry PRIVATE -w)

file(GLOB SEC_SRC ${TP}/bounds_checking_function/src/*.c)
add_library(securec STATIC ${SEC_SRC})
target_include_directories(securec PUBLIC ${TP}/bounds_checking_function/include)
target_compile_options(securec PRIVATE -w)

add_library(cjson STATIC ${TP}/cJSON/cJSON.c)
target_include_directories(cjson PUBLIC ${TP}/cJSON)

set(ICU ${TP}/icu/icu4c/source/common)
set(ICU_SRC)
foreach(f cmemory cstring ubidi ubidi_props ubidiln ubidiwrt uchar udataswp uinvchar ustring utf_impl ucptrie utrie2 ushape)
  list(APPEND ICU_SRC ${ICU}/${f}.cpp)
endforeach()
add_library(icu_min STATIC ${ICU_SRC})
target_include_directories(icu_min PUBLIC ${ICU})
target_compile_definitions(icu_min PRIVATE U_COMMON_IMPLEMENTATION)
target_compile_options(icu_min PRIVATE -w)

file(GLOB I18N_SRC ${TP}/i18n_lite/frameworks/i18n/src/*.cpp)
add_library(i18n STATIC ${I18N_SRC})
target_include_directories(i18n PUBLIC ${TP}/i18n_lite/interfaces/kits/i18n/include
  ${TP}/i18n_lite/frameworks/i18n/include)
target_link_libraries(i18n PUBLIC securec)
target_compile_options(i18n PRIVATE -w)

# --- graphic_ui: pełny zestaw komponentów z renderowaniem programowym ---
set(UI ${TP}/ui_lite)
set(GU ${TP}/graphic_utils_lite)
file(GLOB_RECURSE GRAPHIC_SRC ${UI}/frameworks/*.cpp ${GU}/frameworks/*.cpp)
list(FILTER GRAPHIC_SRC EXCLUDE REGEX "/hals/|/window/|/hi3516/|/dock/ohos/|ui_surface_view|ui_screenshot|ui_video|ui_dump_dom|gif|/test/|view_transition|offset_path|path_animator|transition_animator|linear_gradient_builder|ui_font_manager")
add_library(graphic STATIC ${GRAPHIC_SRC} src/text_shaping.cpp)
target_include_directories(graphic PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/shim ${UI}/interfaces/kits ${UI}/interfaces/innerkits
  ${UI}/frameworks ${GU}/interfaces/kits ${GU}/interfaces/innerkits ${GU}/frameworks PRIVATE ${EP}/include ${EP}/include/freetype2
  ${CMAKE_BINARY_DIR}/freetype_ep-prefix/src/freetype_ep/include)
target_compile_definitions(graphic PUBLIC HWEMU=1 ENABLE_WINDOW=0 ENABLE_FRAME_BUFFER=0 ENABLE_ARM_NEON=0
  ENABLE_GFX_ENGINES=0 ENABLE_JPEG=1 ENABLE_PNG=1 ENABLE_GIF=0 ENABLE_HARDWARE_ACCELERATION=0
  ENABLE_SHAPING=0 ENABLE_ICU=1 ENABLE_VECTOR_FONT=1 ENABLE_BITMAP_FONT=0 ENABLE_MULTI_FONT=1 ENABLE_STATIC_FONT=0
  ENABLE_SPANNABLE_STRING=1 ENABLE_ROTATE_INPUT=1 ENABLE_VIBRATOR=1 ENABLE_FOCUS_MANAGER=1 ENABLE_CANVAS_EXTEND=1
  DEFAULT_ANIMATION=1 DEFAULT_VECTOR_FONT_FILENAME="HarmonyOS_Sans_Regular.ttf" FEATURE_COMPONENT_TEXT_SPANNABLE=1 FEATURE_COMPONENT_SVG=1
  GRAPHIC_ENABLE_LINECAP_FLAG=1 GRAPHIC_ENABLE_LINEJOIN_FLAG=1 GRAPHIC_ENABLE_ELLIPSE_FLAG=1
  GRAPHIC_ENABLE_BEZIER_ARC_FLAG=1 GRAPHIC_ENABLE_ARC_FLAG=1 GRAPHIC_ENABLE_ROUNDEDRECT_FLAG=1
  GRAPHIC_ENABLE_DASH_GENERATE_FLAG=1 GRAPHIC_ENABLE_BLUR_EFFECT_FLAG=1 GRAPHIC_ENABLE_SHADOW_EFFECT_FLAG=1
  GRAPHIC_ENABLE_GRADIENT_FILL_FLAG=1 GRAPHIC_ENABLE_PATTERN_FILL_FLAG=1 GRAPHIC_ENABLE_DRAW_IMAGE_FLAG=1
  GRAPHIC_ENABLE_DRAW_TEXT_FLAG=1 GRAPHIC_ENABLE_FLEX_LAYOUT_ENHANCEMENT=0 GRAPHIC_ENABLE_COMPONENT_GRADIENT_FLAG=0)
target_compile_options(graphic PRIVATE -w)
# svg_animation.cpp liczy na isfinite w globalnej przestrzeni nazw.
set_source_files_properties(${UI}/frameworks/svg/svg_animation.cpp PROPERTIES COMPILE_OPTIONS "-includemath.h")
target_link_libraries(graphic PUBLIC securec cjson icu_min)
add_dependencies(graphic png_ep jpeg_ep freetype_ep)

# --- ACE Lite: framework JS UI ---
set(ACE ${TP}/ace_engine_lite/frameworks)
file(GLOB_RECURSE ACE_SRC ${ACE}/src/core/*.cpp ${ACE}/common/*.cpp ${ACE}/native_engine/*.cpp ${ACE}/module_manager/*.cpp)
list(FILTER ACE_SRC EXCLUDE REGEX "/test/|ace_ability|message_queue_utils|sample_module|flex_layout_utils|component_flex|component_animation|component_gradient|gradient_parser|path_parser|keyframes_transition|element_transition|transition_executor|transition_parser|page_transition|_clock_|clock_hand|tab_|tabs_")
add_library(ace STATIC ${ACE_SRC})
file(GLOB_RECURSE ACE_HDRS ${ACE}/*.h)
set(ACE_DIRS)
foreach(h ${ACE_HDRS})
  if(NOT h MATCHES "/test/|/targets/.*/|/tools/|/examples/")
    get_filename_component(d ${h} DIRECTORY)
    list(APPEND ACE_DIRS ${d})
  endif()
endforeach()
list(REMOVE_DUPLICATES ACE_DIRS)
set(UIK ${UI}/interfaces/kits)
target_include_directories(ace PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/config ${ACE}/src/core ${ACE}/native_engine ${ACE}/native_engine/jsi ${ACE_DIRS}
  ${TP}/ace_engine_lite/interfaces/inner_api/builtin/async ${TP}/ace_engine_lite/interfaces/inner_api/builtin/base
  ${TP}/ace_engine_lite/interfaces/inner_api/builtin/jsi ${UIK}/animator ${UIK}/common ${UIK}/components ${UIK}/dfx
  ${UIK}/events ${UIK}/font ${UIK}/svg ${UIK}/layout ${UIK}/themes ${UI}/interfaces/innerkits/dock ${UI}/interfaces/innerkits/common
  ${UI}/interfaces/innerkits/font)
target_compile_options(ace PRIVATE -w)
target_link_libraries(ace PUBLIC graphic jerry i18n)

# --- proces emulatora ---
add_executable(hwemu-engine src/main.cpp src/ipc.cpp src/display.cpp src/platform.cpp src/bridge.cpp src/overlay.cpp
  src/inspector.cpp)
target_compile_options(hwemu-engine PRIVATE -Wall)
target_link_libraries(hwemu-engine PRIVATE -Wl,--start-group ace graphic jerry i18n cjson securec icu_min -Wl,--end-group
  ${EP}/lib/libpng16.a ${EP}/lib/libjpeg.a ${EP}/lib/libfreetype.a ${EP}/lib/libz.a m)
include(CheckCXXSourceCompiles)
set(CMAKE_REQUIRED_LINK_OPTIONS -static-libstdc++ -static-libgcc)
check_cxx_source_compiles("#include <string>\nint main(int c, char **v) { return std::string(v[0]).size() == 0; }" HWEMU_STATIC_STDCXX)
unset(CMAKE_REQUIRED_LINK_OPTIONS)
if(HWEMU_STATIC_STDCXX AND NOT HWEMU_SANITIZE)
  target_link_options(hwemu-engine PRIVATE -static-libstdc++ -static-libgcc)
endif()
