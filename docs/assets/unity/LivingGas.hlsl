// Living gas, part 1: what the simulation and the picture both need.
// Lengths are in r_s (the radius of the event horizon), times in r_s / c.
// The disk reaches from r = 2 to r = 10.
#ifndef LIVING_GAS_INCLUDED
#define LIVING_GAS_INCLUDED

#define PI 3.14159265

// ---------------------------------------------------------------- the grid (lessons H6 and H8)

#define kCellsAround 1024
#define kCellsAcross 262             // ln(10 / 2) / kCellSize
#define kCellSize (2.0 * PI / kCellsAround)

float g_GasTime;                     // the time of the last step
float g_SinceStep;                   // the time since then
Texture2D<float> g_Gas;
SamplerState sampler_g_Gas;          // bilinear, repeat in x, clamp in y
StructuredBuffer<float> g_Mark;      // the angle of column 0 of every ring, in turns

// Angle per time of gas on a circle. Lengths in r_s, times in r_s / c.
float Omega(float r)
{
    return 0.70710678 / (r * sqrt(r));
}

// For a light ray: the density at a place, blended between two rings.
// g_SinceStep: the time since the last step.
float ReadGas(float2 pos)
{
    float r = length(pos);
    float turns = atan2(pos.y, pos.x) / (2.0 * PI) - Omega(r) * g_SinceStep / (2.0 * PI);
    float row = clamp(log(r / 2.0) / kCellSize - 0.5, 0.0, kCellsAcross - 1.001);
    int ring = (int)row;
    float2 uv = float2(turns - g_Mark[ring] + 0.5 / kCellsAround, (ring + 0.5) / kCellsAcross);
    float2 uv1 = float2(turns - g_Mark[ring + 1] + 0.5 / kCellsAround, (ring + 1.5) / kCellsAcross);
    float inner = g_Gas.SampleLevel(sampler_g_Gas, uv, 0);
    float outer = g_Gas.SampleLevel(sampler_g_Gas, uv1, 0);
    return lerp(inner, outer, row - ring);
}

// ---------------------------------------------------------------- places for the noise (lesson H16)

#define kPlacePeriod 16.0            // how long a name tag lives

Texture2D<float4> g_Places;          // since clock A (xy) and clock B (zw) started:
SamplerState sampler_g_Places;       // carried along the orbit and outward, in radians

float ClockAge(int k)
{
    return frac(g_GasTime / kPlacePeriod + 0.5 * k) * kPlacePeriod;
}

float4 ReadPlaces(float turns, float row)
{
    row = clamp(row, 0.0, kCellsAcross - 1.001);
    int ring = (int)row;
    float x = turns + 0.5 / kCellsAround;
    float2 inner = float2(x - g_Mark[ring], (ring + 0.5) / kCellsAcross);
    float2 outer = float2(x - g_Mark[ring + 1], (ring + 1.5) / kCellsAcross);
    return lerp(g_Places.SampleLevel(sampler_g_Places, inner, 0),
                g_Places.SampleLevel(sampler_g_Places, outer, 0), row - ring);
}

#endif
