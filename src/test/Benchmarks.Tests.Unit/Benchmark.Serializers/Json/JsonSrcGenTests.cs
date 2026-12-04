using System.Reflection;
using Benchmarks.Serializers.Json.Models;
using JsonAdapter = Benchmarks.Serializers.Json.Serializers;

namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Json;

public sealed class JsonSrcGenTests
{
    [Fact]
    public async Task Converter_ReusesInstanceOnlyWithinItsThread()
    {
        const BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Static;
        var cache = typeof(JsonAdapter).GetField("_converter", flags)
            ?? typeof(JsonAdapter).GetField("JsonConverter", flags);
        Assert.NotNull(cache);

        var first = await ReadConverterOnWorkerThread(cache);
        var second = await ReadConverterOnWorkerThread(cache);

        Assert.NotSame(first, second);
    }

    private static Task<object> ReadConverterOnWorkerThread(FieldInfo cache) =>
        Task.Factory.StartNew(() =>
        {
            SimpleSrcGenModel[] models = [new() { TestInt = 7, TestBool = true, TestString = "sample" }];
            var first = JsonAdapter.JsonSrcGenSerializeSimpleString(models);
            var converter = cache.GetValue(null);
            Assert.NotNull(converter);

            var second = JsonAdapter.JsonSrcGenSerializeSimpleString(models);
            Assert.Equal(first, second);
            Assert.Same(converter, cache.GetValue(null));
            return converter;
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
}
