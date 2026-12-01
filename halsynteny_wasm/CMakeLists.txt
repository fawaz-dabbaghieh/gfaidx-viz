cmake_minimum_required(VERSION 3.20)
project(halsynteny_wasm LANGUAGES CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Build this with emcmake (see build.sh)")
endif()

# halSynteny's chaining only (hal/, unchanged from HAL): no HAL library, no
# HAL file reading.
add_executable(halsynteny-wasm bindings.cpp hal/psl_merger.cpp hal/psl_io.cpp)
target_include_directories(halsynteny-wasm PRIVATE hal)
target_compile_features(halsynteny-wasm PRIVATE cxx_std_17)
target_compile_options(halsynteny-wasm PRIVATE -O3)
target_link_options(halsynteny-wasm PRIVATE
    -O3
    "-sWASM=1"
    "-sALLOW_MEMORY_GROWTH=1"
    "-sMODULARIZE=1"
    "-sEXPORT_ES6=1"
    "-sEXPORT_NAME=createHalSyntenyModule"
    # node too, so the unit tests can run the real module.
    "-sENVIRONMENT=web,worker,node"
    --bind
)

# Produces halsynteny.js and halsynteny.wasm; build.sh copies them into js/.
set_target_properties(halsynteny-wasm PROPERTIES
    OUTPUT_NAME halsynteny
    SUFFIX ".js"
)
