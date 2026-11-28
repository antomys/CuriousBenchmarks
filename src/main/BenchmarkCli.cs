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
            return args.Any(IsInformationalArgument) ? 0 : 1;

        return summaries.Any(s => s.HasCriticalValidationErrors || s.Reports.Any(r => !r.Success || r.ResultStatistics is null))
            ? 1
            : 0;
    }

    // "-h" is deliberately not listed: in BenchmarkDotNet 0.15.x it is --hide (hide columns); help is --help only.
    private static bool IsInformationalArgument(string arg) =>
        arg.Split('=', 2)[0] is var name &&
        (name.Equals("--list", StringComparison.OrdinalIgnoreCase) ||
         name.Equals("--info", StringComparison.OrdinalIgnoreCase) ||
         name.Equals("--help", StringComparison.OrdinalIgnoreCase) ||
         name.Equals("--version", StringComparison.OrdinalIgnoreCase));
}
