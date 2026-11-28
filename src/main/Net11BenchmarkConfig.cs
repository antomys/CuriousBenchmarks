using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Jobs;
using BenchmarkDotNet.Toolchains;
using BenchmarkDotNet.Toolchains.CsProj;
using BenchmarkDotNet.Toolchains.DotNetCli;

[assembly: Benchmarks.Net11BenchmarkConfig]

namespace Benchmarks;

// BDN 0.15.8's SDK version validator only recognizes runtimes through .NET 10.
// Keep its standard out-of-process generator, build and runner for the actual TFM;
// a mutator sets only the toolchain, leaving CLI job settings (Dry, Short, etc.) intact.
[AttributeUsage(AttributeTargets.Assembly)]
internal sealed class Net11BenchmarkConfigAttribute : Attribute, IConfigSource
{
    public IConfig Config { get; }

    public static string? GetUnsupportedArgument(string[] args)
    {
        foreach (var arg in args)
        {
            var option = arg.Split('=', 2)[0];
            // Any runtime override is unsupported, including NativeAOT. Do not inspect unrelated values (e.g. filters).
            if (option.ToLowerInvariant() is "--inprocess" or "-i" or "--cli" or "--runtimes" or "-r" or "--corerun"
                or "--clrversion" or "--monopath" or "--ilcompilerversion")
            {
                return arg;
            }
        }

        return null;
    }

    public Net11BenchmarkConfigAttribute()
    {
        var sdk = CsProjCoreToolchain.From(new NetCoreAppSettings("net11.0", null, ".NET 11.0"));
        var toolchain = new Toolchain(sdk.Name, sdk.Generator, sdk.Builder, sdk.Executor);
        // Parallel build partitioning also queries the hard-coded runtime version table.
        Config = ManualConfig.CreateEmpty()
            .WithOption(ConfigOptions.DisableParallelBuild, true)
            .AddJob(Job.Default.WithToolchain(toolchain).AsMutator());
    }
}
