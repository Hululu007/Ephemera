// 在程序自己的进程里运行 Node，并把它的输出转到系统日志
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "node.h"

static int pipes[2];

static void *pump(void *) {
    char buf[1024];
    std::string line;
    ssize_t n;
    while ((n = read(pipes[0], buf, sizeof buf)) > 0) {
        for (ssize_t i = 0; i < n; i++) {
            if (buf[i] == '\n' || line.size() > 900) {
                __android_log_write(ANDROID_LOG_INFO, "Ephemera.node", line.c_str());
                line.clear();
                if (buf[i] == '\n') continue;
            }
            line.push_back(buf[i]);
        }
    }
    return nullptr;
}

extern "C" JNIEXPORT jint JNICALL
Java_io_github_ephemera_Core_startNode(JNIEnv *env, jclass, jobjectArray args) {
    setvbuf(stdout, nullptr, _IOLBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (pipe(pipes) == 0) {
        dup2(pipes[1], STDOUT_FILENO);
        dup2(pipes[1], STDERR_FILENO);
        pthread_t t;
        if (pthread_create(&t, nullptr, pump, nullptr) == 0) pthread_detach(t);
        atexit([] { usleep(300000); }); // 出错退出时，等日志转完再走
    }
    // Node 要求这些参数在内存里首尾相接
    const int count = env->GetArrayLength(args);
    std::vector<std::string> list;
    size_t total = 0;
    for (int i = 0; i < count; i++) {
        auto s = (jstring) env->GetObjectArrayElement(args, i);
        const char *c = env->GetStringUTFChars(s, nullptr);
        list.emplace_back(c);
        total += list.back().size() + 1;
        env->ReleaseStringUTFChars(s, c);
    }
    char *block = (char *) calloc(total, 1);
    std::vector<char *> argv;
    char *p = block;
    for (auto &s : list) {
        memcpy(p, s.c_str(), s.size() + 1);
        argv.push_back(p);
        p += s.size() + 1;
    }
    argv.push_back(nullptr);
    return node::Start(count, argv.data());
}
