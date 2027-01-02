using System;

// Upgraded Ambilight Studio symmetric edge/transition black-bar detector.
// Detects letterbox (top/bottom) and pillarbox (left/right) bars on the luma plane
// while protecting against dark video over ambient glow and uneven frame noise.
internal sealed class BlackBarAxis
{
    private int candidate;
    private int votes;

    public int Inset { get; private set; }
    public int Near { get; private set; }
    public int Far { get; private set; }
    public int EdgeY { get; private set; }

    public void Reset()
    {
        candidate = 0;
        votes = 0;
        Inset = 0;
        Near = 0;
        Far = 0;
        EdgeY = 0;
    }

    private static unsafe int Boundary(byte* edge, int step, int across, int pitch, int length, out int black)
    {
        int sum = 0;
        int samples = 15;
        for (int i = 1; i <= samples; i++)
            sum += edge[(i * across / (samples + 1)) * pitch];
        black = sum / samples;
        // Guard against bright border or elevated ambient glow (>42 luma cannot be a black bar)
        if (black > 42) return 0;

        int threshold = Math.Max(24, Math.Min(40, black + 7));
        int maxDepth = length / 4;
        int run = 0;
        for (int depth = 0; depth < maxDepth; depth++)
        {
            int bright = 0;
            for (int i = 1; i <= samples && bright < 4; i++)
            {
                if (edge[depth * step + (i * across / (samples + 1)) * pitch] > threshold)
                    bright++;
            }
            if (bright >= 4)
            {
                run++;
                if (run == 2) return depth - 1;
            }
            else
            {
                run = 0;
            }
        }
        return -1;
    }

    public unsafe void Scan(byte* luma, int stride, int length, int across, bool rows)
    {
        if (luma == null || length < 16 || across < 16) return;
        int step = rows ? stride : 1;
        int pitch = rows ? 1 : stride;
        int nearY, farY;
        Near = Boundary(luma, step, across, pitch, length, out nearY);
        Far = Boundary(luma + (length - 1) * step, -step, across, pitch, length, out farY);
        EdgeY = Math.Max(nearY, farY);

        int observed;
        if ((Near >= 0 && Near <= 1) || (Far >= 0 && Far <= 1))
        {
            observed = 0;
        }
        else if (Near < 0 || Far < 0)
        {
            // Entire frame is dark — keep current crop instead of flickering
            votes = 0;
            return;
        }
        else
        {
            int tolerance = Math.Max(4, length / 45);
            if (Math.Abs(Near - Far) > tolerance)
            {
                votes = 0;
                return;
            }
            observed = Math.Max(Near, Far);
        }

        if ((observed == 0) != (candidate == 0) || Math.Abs(candidate - observed) > 2)
        {
            candidate = observed;
            votes = 0;
        }
        int requiredVotes = observed == 0 ? 2 : 3;
        if (votes < requiredVotes && ++votes == requiredVotes)
        {
            Inset = candidate;
        }
    }
}
