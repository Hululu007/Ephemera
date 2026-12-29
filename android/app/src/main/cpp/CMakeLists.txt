cmake_minimum_required(VERSION 3.22)
project(ephemera CXX)

add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES IMPORTED_LOCATION ${CMAKE_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so)

add_library(ephemera SHARED node.cpp)
target_compile_features(ephemera PRIVATE cxx_std_17)
target_include_directories(ephemera PRIVATE include/node)
target_link_options(ephemera PRIVATE -Wl,-z,max-page-size=16384)
target_link_libraries(ephemera node log)
