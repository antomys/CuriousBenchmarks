using BenchmarkDotNet.Attributes;
using Benchmarks.String.Benchmarks;

namespace Benchmarks.Tests.Unit.Benchmark.String;

/// <summary>
///     A string passed to Consumer through its IEnumerable overload is enumerated one character at a time, which adds
///     work that grows with the result. These benchmarks hand the string back to BenchmarkDotNet instead.
/// </summary>
public sealed class StringResultBenchmarkTests
{
    [Theory, InlineData(typeof(GenerationBenchmarks), 5), InlineData(typeof(SingleDashStringBenchmarks), 3), InlineData(typeof(SingleLinkStringBenchmarks), 3)]
    public void Benchmarks_ReturnTheString(Type type, int expected)
    {
        var benchmarks = type.GetMethods().Where(method => method.IsDefined(typeof(BenchmarkAttribute), false)).ToArray();

        Assert.Equal(expected, benchmarks.Length);
        Assert.All(benchmarks, method => Assert.Equal(typeof(string), method.ReturnType));
    }

    [Fact]
    public void Generation_ReturnsARequestedLength()
    {
        var benchmarks = new GenerationBenchmarks { GenSize = 100 };

        Assert.Equal(100, benchmarks.OriginalRandomString().Length);
        Assert.Equal(100, benchmarks.HashSetRandomString().Length);
        Assert.Equal(100, benchmarks.SpanOwnerRandomString().Length);
        Assert.Equal(100, benchmarks.ArrayPoolRandomString().Length);
        Assert.Equal(100, benchmarks.CryptoMlkPwgerString().Length);
    }
}
