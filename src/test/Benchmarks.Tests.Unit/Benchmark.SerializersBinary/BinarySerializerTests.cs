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

    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(100)]
    public void MsgPackLight_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.MsgPackLightSerializeBytes(models);
        AssertEquivalent(BinarySerializers.MsgPackLightDeserializeBytes(bytes), models);
    }

    [Theory, InlineData(0), InlineData(10)]
    public void MsgPackLight_ShouldBeWireCompatibleWith_MessagePack(int count)
    {
        var models = CreateModels(count);

        // The benchmark compares both on the same bytes (MessagePackObject(true) => map format).
        AssertEquivalent(BinarySerializers.MsgPackLightDeserializeBytes(BinarySerializers.MessagePackSerializeBytes(models)), models);
        AssertEquivalent(BinarySerializers.MessagePackDeserializeBytes<SimpleModel>(BinarySerializers.MsgPackLightSerializeBytes(models)), models);
    }

    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(100)]
    public void FlatBuffers_RoundTrip(int count)
    {
        var models = CreateModels(count);
        var bytes = BinarySerializers.FlatBufferSerializeBytes(models);
        var result = BinarySerializers.FlatBufferDeserializeBytes<SimpleModel>(bytes);

        result.ModelsLength.Should().Be(count);
        var actual = Enumerable.Range(0, count)
            .Select(i => result.Models(i)!.Value)
            .Select(m => (m.TestInt, m.TestString, m.TestBool))
            .ToArray();
        var expected = models.Select(m => (m.TestInt, m.TestString, m.TestBool)).ToArray();

        actual.Should().Equal(expected);
    }
}
