namespace Benchmarks.QueryBuilder.Services.Query;

internal static class QueryBuffer
{
    internal const int StackLimit = 64;

    internal static int GetPairLength(string key, string value) =>
        checked(2 + GetEscapedLength(key) + GetEscapedLength(value));

    private static int GetEscapedLength(string value)
    {
        var length = 0;
        checked
        {
            for (var i = 0; i < value.Length; i++)
            {
                var c = value[i];
                if (char.IsAsciiLetterOrDigit(c) || c is '-' or '.' or '_' or '~')
                    length++;
                else if (c < 0x80)
                    length += 3;
                else if (c < 0x800)
                    length += 6;
                else if (char.IsHighSurrogate(c) && i + 1 < value.Length && char.IsLowSurrogate(value[i + 1]))
                {
                    length += 12;
                    i++;
                }
                else
                    // Uri.EscapeDataString emits U+FFFD for an unmatched surrogate, also three UTF-8 bytes.
                    length += 9;
            }
        }

        return length;
    }
}
