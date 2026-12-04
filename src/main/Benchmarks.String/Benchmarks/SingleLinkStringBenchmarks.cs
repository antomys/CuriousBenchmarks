using System.Diagnostics.CodeAnalysis;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Engines;
using Benchmarks.String.Benchmarks.Abstractions;
using Benchmarks.String.Services;

namespace Benchmarks.String.Benchmarks;

/// <summary>
///     Benchmarking building link.
/// </summary>
[ExcludeFromCodeCoverage]
public class SingleLinkStringBenchmarks : BenchmarkBase
{
    /// <summary>
    ///     Generates link format with SpanOwner.
    /// </summary>
    [BenchmarkCategory(Group.LinkFormat), Benchmark]
    public string LinkFormatSpanOwnerString()
    {
        return SpanOwnerStringService.ToLinkFormat(TestStringArray.Values);
    }

    /// <summary>
    ///     Generates link format with regex.
    /// </summary>
    [BenchmarkCategory(Group.LinkFormat), Benchmark]
    public string LinkFormatRegexString()
    {
        return RegexStringService.ToLinkFormat(TestStringArray.Values);
    }

    /// <summary>
    ///     Generate with ArrayPool.
    /// </summary>
    [BenchmarkCategory(Group.LinkFormat), Benchmark]
    public string LinkFormatArrayPoolString()
    {
        return ArrayPoolStringService.ToLinkFormat(TestStringArray.Values);
    }
}