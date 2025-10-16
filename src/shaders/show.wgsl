struct VSOut {
    @builtin(position) position : vec4f,
    @location(0) uv : vec2f
}

@group(0) @binding(0) var Sampler: sampler;
@group(0) @binding(1) var terrainTexture: texture_2d<f32>;
@group(0) @binding(2) var paletteTexture: texture_2d<f32>;
@group(0) @binding(3) var<uniform> elevationRange: vec2f;
 
const vertices = array<vec4f, 4>(
    vec4(-1.0, 1.0, 0.0, 0.0), 
    vec4(1.0, 1.0, 1.0, 0.0), 
    vec4(-1.0, -1.0, 0.0, 1.0), 
    vec4(1.0, -1.0, 1.0, 1.0)
);

fn colorMapping(elevation : f32) -> vec3f{
    let intervalNum = floor(elevationRange.y - elevationRange.x);
    let intervalIndex = floor(elevationRange.y - elevation);
    // let rate = pow(2.71828, -0.7 * (1.0 - intervalIndex / intervalNum));
    let rate = (elevation - elevationRange.x) / (elevationRange.y - elevationRange.x);
    let uv = vec2f(rate, 0.5);
    return textureSample(paletteTexture, Sampler, uv).rgb;
}

// fn loadTerrainInfo(vec2 uv, vec2 offset) -> f32{
//     let texSize = textureDimensions(terrainTexture, 0);
//     let e = textureLoad(terrainTexture, vec2(u32(uv * texSize + offset)), 0).r;
//     return e;
// }

@vertex
fn vsMain(
    @builtin(vertex_index) vertexIndex : u32,
) -> VSOut {

    let attributes : vec4f = vertices[vertexIndex];

    var out: VSOut;
    out.position = vec4f(attributes.xy, 0.0, 1.0);
    out.uv = attributes.zw;

    return out;
}

@fragment
fn fsMain(
    in : VSOut,
) -> @location(0) vec4f {

    let value = textureSample(terrainTexture, Sampler, in.uv);
    let e = value.r;


    var outColor: vec4f;

    let depthRate = (e - elevationRange.x) / (elevationRange.y - elevationRange.x);
    // let h = (value.r + 10.0) / 15.0;
    // return vec4f(0.3 * h, h, 1 - h, 0.5);
    let color = colorMapping(e);
    // return vec4f(color, 1.0 - pow(2.71828, -20.0 * (1.0 - depthRate)));
    let alpha = clamp(-value.r, 0.0, 1.0);
    outColor = vec4f(color * alpha, alpha);

    let red = vec4f(1.0, 0.0, 0.0, 1.0);
    let grey = vec4f(0.5, 0.5, 0.5, 1.0);

    if (value.g > 0.0) {
        return select(red, grey, value.g > 0.6);
    }
    
    return outColor;
}