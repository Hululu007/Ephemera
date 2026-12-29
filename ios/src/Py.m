#import "Py.h"
#import <Python/Python.h>

static dispatch_queue_t queue;
static PyObject *host; // ios/python/host.py
static NSString *broken; // 起不来的原因：同一个程序里 Python 只能起一次，不再重试

/// 取出 Python 刚报的错，变成一行字
static NSString *trouble(void) {
    PyObject *e = PyErr_GetRaisedException();
    if (!e) return @"未知错误";
    PyObject *s = PyObject_Str(e);
    const char *c = s ? PyUnicode_AsUTF8(s) : NULL;
    NSString *r = [NSString stringWithFormat:@"%s: %s", Py_TYPE(e)->tp_name, c ?: ""];
    Py_XDECREF(s);
    Py_DECREF(e);
    PyErr_Clear();
    return r;
}

@implementation Py

/// 第一次用到 Python 爬虫时才起，平时不占内存
+ (NSString *)boot {
    if (!host && !broken) {
        // 队列里的线程栈只有 512 KB，启动时要编译不少脚本：换一个栈大的线程来做
        dispatch_semaphore_t ready = dispatch_semaphore_create(0);
        NSThread *t = [[NSThread alloc] initWithBlock:^{ broken = [self begin]; dispatch_semaphore_signal(ready); }];
        t.stackSize = 8 << 20;
        t.qualityOfService = NSQualityOfServiceUserInitiated;
        [t start];
        dispatch_semaphore_wait(ready, DISPATCH_TIME_FOREVER);
        [Core trace:[@"Python：" stringByAppendingString:broken ?: @"起来了"]];
    }
    return broken;
}

+ (NSString *)begin {
    NSString *res = NSBundle.mainBundle.resourcePath;
    PyPreConfig pre;
    PyPreConfig_InitIsolatedConfig(&pre);
    pre.utf8_mode = 1;
    PyStatus st = Py_PreInitialize(&pre);
    if (PyStatus_Exception(st)) return @(st.err_msg ?: "Python 起不来");
    PyConfig c;
    PyConfig_InitIsolatedConfig(&c);
    c.buffered_stdio = 0;
    c.write_bytecode = 0;
    c.install_signal_handlers = 0;
    PyConfig_SetBytesString(&c, &c.home, [res stringByAppendingPathComponent:@"python"].UTF8String);
    PyConfig_SetBytesString(&c, &c.executable, NSBundle.mainBundle.executablePath.UTF8String);
    st = PyConfig_Read(&c);
    if (!PyStatus_Exception(st)) st = Py_InitializeFromConfig(&c);
    PyConfig_Clear(&c);
    if (PyStatus_Exception(st)) return @(st.err_msg ?: "Python 起不来");
    // 起来以后再加：起的时候 Python 会自己重算一遍查找目录
    PyObject *paths = PySys_GetObject("path");
    for (NSString *sub in @[@"python-host", @"python-packages"]) {
        PyObject *s = PyUnicode_FromString([res stringByAppendingPathComponent:sub].UTF8String);
        if (paths && s) PyList_Append(paths, s);
        Py_XDECREF(s);
    }
    host = PyImport_ImportModule("host");
    NSString *e = host ? nil : trouble();
    PyEval_SaveThread();
    return e;
}

+ (void)start:(NSDictionary *)p done:(Done)done {
    static dispatch_once_t once;
    dispatch_once(&once, ^{ queue = dispatch_queue_create("py", DISPATCH_QUEUE_SERIAL); });
    dispatch_async(queue, ^{
        NSString *e = [self boot];
        if (!e) {
            PyGILState_STATE g = PyGILState_Ensure();
            NSString *args = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:p[@"args"] options:0 error:nil] encoding:NSUTF8StringEncoding];
            PyObject *r = PyObject_CallMethod(host, "start", "issss", [p[@"port"] intValue], [p[@"secret"] UTF8String], [p[@"id"] description].UTF8String, args.UTF8String, NSHomeDirectory().UTF8String);
            if (!r) e = trouble();
            Py_XDECREF(r);
            PyGILState_Release(g);
        }
        dispatch_async(dispatch_get_main_queue(), ^{ done(e ? nil : @YES, e); });
    });
}

+ (void)stop:(NSString *)ident {
    if (!queue) return;
    dispatch_async(queue, ^{
        if (!host) return;
        PyGILState_STATE g = PyGILState_Ensure();
        PyObject *r = PyObject_CallMethod(host, "stop", "s", [ident description].UTF8String);
        if (!r) PyErr_Clear();
        Py_XDECREF(r);
        PyGILState_Release(g);
    });
}

@end
