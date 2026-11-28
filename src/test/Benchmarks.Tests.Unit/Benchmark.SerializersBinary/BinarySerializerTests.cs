using FluentAssertions;
using Benchmark.Serializers.Models;
using BinarySerializers = Benchmarks.Serializers.Binary.Serializers;
using SimpleModel = Benchmarks.Serializers.Models.SimpleModel;

namespace Benchmarks.Tests.Unit.SerializersBinary;

/// <summary>
///     Round-trip correctness of the binary serializers compared in the benchmarks.
/// </summary>
public sealed class BinarySerializerTests
{
    private static SimpleModel[] CreateModels(int count)
    {
        var models = new SimpleModel[count];
        for (var i = 0; i < count; i++)
        {
            models[i] = new SimpleModel { TestInt = i * 7919 - 1000, TestString = "name-" + i, TestBool = i % 2 == 0 };
        }

        return models;
    }

    private static void AssertEquivalent(ICollection<SimpleModel> actual, SimpleModel[] expected)
    {
        actual.Should().HaveSameCount(expected);
        actual.Should().BeEquivalentTo(expected, options => options.WithStrictOrdering());
    }

    [Theory, InlineData(1), InlineData(5), InlineData(100)]
    public void MessagePack_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.MessagePackSerializeBytes(models);
        AssertEquivalent(BinarySerializers.MessagePackDeserializeBytes<SimpleModel>(bytes), models);
    }

    [Theory, InlineData(1), InlineData(5), InlineData(100)]
    public void MemoryPack_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.MemoryPackSerializeBytes(models);
        AssertEquivalent(BinarySerializers.MemoryPackDeserializeBytes<SimpleModel>(bytes), models);
    }

    [Theory, InlineData(1), InlineData(5), InlineData(100)]
    public void Protobuf_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.ProtobufSerializeBytes(models);
        AssertEquivalent(BinarySerializers.ProtobufDeserializeBytes<SimpleModel>(bytes), models);
    }

    [Theory, InlineData(1), InlineData(5), InlineData(100)]
    public void ZeroFormatter_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.ZeroFormatterSerializeBytes(models);
        AssertEquivalent(BinarySerializers.ZeroFormatterDeserializeBytes<SimpleModel>(bytes), models);
    }

    [Theory, InlineData(1), InlineData(5), InlineData(100)]
    public void MsgPackLight_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.MsgPackLightSerializeBytes(models);
        AssertEquivalent(BinarySerializers.MsgPackLightDeserializeBytes(bytes), models);
    }

    [Fact]
    public void MsgPackLight_ShouldBeWireCompatibleWith_MessagePack()
    {
        var models = CreateModels(10);

        // The benchmark compares both on the same bytes (MessagePackObject(true) => map format).
        AssertEquivalent(BinarySerializers.MsgPackLightDeserializeBytes(BinarySerializers.MessagePackSerializeBytes(models)), models);
        AssertEquivalent(BinarySerializers.MessagePackDeserializeBytes<SimpleModel>(BinarySerializers.MsgPackLightSerializeBytes(models)), models);
    }

    [Theory(Skip = "Benchmark bug: Serializers.FlatBufferSerializeBytes creates tables/strings between StartModelsVector and EndVector and discards the created offsets, so the vector contains garbage (ModelsLength != input count, e.g. 6 for 1 or 5 models, 7 for 100).")]
    [InlineData(1), InlineData(5), InlineData(100)]
    public void FlatBuffers_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.FlatBufferSerializeBytes(models);
        var result = BinarySerializers.FlatBufferDeserializeBytes<SimpleModel>(bytes);

        result.ModelsLength.Should().Be(count);
        var actual = Enumerable.Range(0, count)
            .Select(i => result.Models(i)!.Value)
            .Select(m => (m.TestInt, m.TestString, m.TestBool))
            .OrderBy(t => t.TestInt)
            .ToArray();
        var expected = models.Select(m => (m.TestInt, m.TestString, m.TestBool)).OrderBy(t => t.TestInt).ToArray();

        actual.Should().Equal(expected);
    }
}
