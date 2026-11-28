using System.Reflection;
using BenchmarkDotNet.Running;

namespace Benchmarks;

internal static class BenchmarkCli
{
    public static int Run(Assembly assembly, string[] args)
    {
#if NET11_0
        if (Net11BenchmarkConfigAttribute.GetUnsupportedArgument(args) is { } unsupported)
        {
            Console.Error.WriteLine($"'{unsupported}' is not supported by the .NET 11 benchmark runner. " +
                                    "It fixes the toolchain to out-of-process .NET 11. Remove the option or use a net10.0 build.");
            return 2;
        }
#endif
        var summaries = BenchmarkSwitcher.FromAssembly(assembly).Run(args.Length == 0 ? ["--filter", "*"] : args).ToArray();
        if (summaries.Length == 0)
            return args.Any(arg => arg.Split('=', 2)[0] is "--list" or "--info" or "--help" or "-h" or "--version") ? 0 : 1;

        return summaries.Any(s => s.HasCriticalValidationErrors || s.Reports.Any(r => !r.Success || r.ResultStatistics is null))
            ? 1
            : 0;
    }
}
