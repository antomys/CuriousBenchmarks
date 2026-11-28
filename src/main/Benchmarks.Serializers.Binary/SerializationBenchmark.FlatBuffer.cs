using Benchmark.Serializers.Models;
using Benchmarks.Serializers.Models;
using Google.FlatBuffers;

namespace Benchmarks.Serializers.Binary;

public static partial class Serializers
{
    /// <summary>
    ///     Opens the FlatBuffers root table without materializing the models.
    /// </summary>
    public static SimpleFlatBufferModels FlatBufferDeserializeBytes<T>(byte[] bytes)
    {
        var buf = new ByteBuffer(bytes);

        return SimpleFlatBufferModels.GetRootAsSimpleFlatBufferModels(buf);
    }

    /// <summary>
    ///     Serializes the models in input order using FlatBuffers.
    /// </summary>
    public static byte[] FlatBufferSerializeBytes(Span<SimpleModel> simpleModels)
    {
        var builder = new FlatBufferBuilder(1024);
        var offsets = new Offset<SimpleFlatBufferModel>[simpleModels.Length];

        for (var i = 0; i < simpleModels.Length; i++)
        {
            var model = simpleModels[i];
            var testString = builder.CreateString(model.TestString);
            offsets[i] = SimpleFlatBufferModel.CreateSimpleFlatBufferModel(
                builder, model.TestInt, testString, model.TestBool);
        }

        var models = SimpleFlatBufferModels.CreateModelsVector(builder, offsets);
        var root = SimpleFlatBufferModels.CreateSimpleFlatBufferModels(builder, models);
        SimpleFlatBufferModels.FinishSimpleFlatBufferModelsBuffer(builder, root);

        return builder.SizedByteArray();
    }
}