using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class TizenServiceHost
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate byte CreateCallback(IntPtr userData);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void TerminateCallback(IntPtr userData);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void AppControlCallback(IntPtr appControl, IntPtr userData);

    [StructLayout(LayoutKind.Sequential)]
    private struct LifecycleCallbacks
    {
        public CreateCallback Create;
        public TerminateCallback Terminate;
        public AppControlCallback AppControl;
    }

    private static readonly CreateCallback CreateHandler = OnCreate;
    private static readonly TerminateCallback TerminateHandler = OnTerminate;
    private static readonly AppControlCallback AppControlHandler = OnAppControl;
    private static Thread _serverThread;
    private static string _dataDirectory;

    [DllImport("appcore-agent", CallingConvention = CallingConvention.Cdecl)]
    private static extern int service_app_main(int argc, IntPtr argv, ref LifecycleCallbacks callbacks, IntPtr userData);

    [DllImport("capi-appfw-app-common.so.0", CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr app_get_data_path();

    [DllImport("libc.so.6", CallingConvention = CallingConvention.Cdecl)]
    private static extern void free(IntPtr pointer);

    internal static bool IsTizenServiceLaunch(string[] args)
    {
        if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("__APP_SVC_PKG_NAME__")))
            return true;
        if (args == null) return false;
        for (int i = 0; i < args.Length; i++)
        {
            if (string.Equals(args[i], "--appType=service", StringComparison.OrdinalIgnoreCase))
                return true;
            if (string.Equals(args[i], "--appType", StringComparison.OrdinalIgnoreCase) &&
                i + 1 < args.Length &&
                string.Equals(args[i + 1], "service", StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
    }

    internal static int Run(string[] args)
    {
        _dataDirectory = ResolveDataDirectory();
        Directory.CreateDirectory(_dataDirectory);

        var callbacks = new LifecycleCallbacks
        {
            Create = CreateHandler,
            Terminate = TerminateHandler,
            AppControl = AppControlHandler
        };
        IntPtr[] argv = BuildArguments(args);
        IntPtr argvPointer = Marshal.AllocHGlobal(IntPtr.Size * (argv.Length + 1));
        try
        {
            for (int i = 0; i < argv.Length; i++)
                Marshal.WriteIntPtr(argvPointer, i * IntPtr.Size, argv[i]);
            Marshal.WriteIntPtr(argvPointer, argv.Length * IntPtr.Size, IntPtr.Zero);
            return service_app_main(argv.Length, argvPointer, ref callbacks, IntPtr.Zero);
        }
        finally
        {
            foreach (IntPtr argument in argv)
                Marshal.FreeHGlobal(argument);
            Marshal.FreeHGlobal(argvPointer);
        }
    }

    private static IntPtr[] BuildArguments(string[] args)
    {
        int count = (args == null ? 0 : args.Length) + 1;
        var pointers = new IntPtr[count];
        pointers[0] = Marshal.StringToHGlobalAnsi("AmbilightTV");
        for (int i = 1; i < count; i++)
            pointers[i] = Marshal.StringToHGlobalAnsi(args[i - 1]);
        return pointers;
    }

    private static string ResolveDataDirectory()
    {
        IntPtr path = app_get_data_path();
        if (path == IntPtr.Zero)
            throw new InvalidOperationException("Tizen did not provide the service application's writable data directory.");
        try
        {
            string value = Marshal.PtrToStringAnsi(path);
            if (string.IsNullOrWhiteSpace(value))
                throw new InvalidOperationException("Tizen returned an empty service data directory.");
            return Path.Combine(value, "ambilight-tv");
        }
        finally
        {
            free(path);
        }
    }

    private static byte OnCreate(IntPtr userData)
    {
        try
        {
            _serverThread = new Thread(() =>
            {
                try
                {
                    StandaloneServer.Run(new[] { "serve", "--bind", "0.0.0.0", "--port", "8199", "--data-dir", _dataDirectory, "--in-process" });
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("Ambilight service failed: " + ex);
                }
            }) { IsBackground = true, Name = "Ambilight TV server" };
            _serverThread.Start();
            return 1;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("Could not start Ambilight service: " + ex);
            return 0;
        }
    }

    private static void OnTerminate(IntPtr userData)
    {
        StandaloneServer.RequestShutdown();
        if (_serverThread != null && !_serverThread.Join(TimeSpan.FromSeconds(5)))
            Console.Error.WriteLine("Ambilight service did not stop within five seconds.");
        _serverThread = null;
    }

    private static void OnAppControl(IntPtr appControl, IntPtr userData)
    {
    }
}
