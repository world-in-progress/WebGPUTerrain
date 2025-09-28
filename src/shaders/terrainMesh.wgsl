struct VSOut {
    @builtin(position) position : vec4f,
    @location(0) vertex: f32,
    @location(1) rgba: vec4f,
    @location(2) h: f32,
}

@group(0) @binding(0) var<storage, read> uvArray : array<f32>;
@group(1) @binding(0) var<storage, read> mvpArray : array<mat4x4<f32>>;
@group(1) @binding(1) var tileTextureArray : texture_2d_array<f32>;

const PI = 3.141592653;

fn altitude2Mercator(lat : f32, alt : f32) -> f32 {
    let earthRadius = 6371008.8;
    let earthCircumference = 2.0 * PI * earthRadius;
    return alt / earthCircumference * cos(lat * PI / 180.0);
}

@vertex
fn vsMain(
    @builtin(vertex_index) vertexIndex : u32,
    @builtin(instance_index) instanceIndex : u32
) -> VSOut {

    let uv = vec2f(uvArray[2 * vertexIndex], uvArray[2 * vertexIndex + 1]);
    let mvp = mvpArray[instanceIndex];

    let offsetInTile = vec2f(mix(0, 8192, uv[0]), mix(0, 8192, uv[1]));

    // Decode from terrain-tgb texture
    let texSize = textureDimensions(tileTextureArray, 0);
    let texcoord = vec2<i32>(i32(uv.x * f32(texSize.x - 1)), i32(uv.y * f32(texSize.y - 1))); 
    let rgbHeight : vec4f = textureLoad(tileTextureArray, texcoord, instanceIndex, 0);
    let R = u32(floor(rgbHeight.r * 256.0));
    let G = u32(floor(rgbHeight.g * 256.0));
    let B = u32(floor(rgbHeight.b * 256.0));

    let height = -10000.0 + ((f32(R) * 65536.0 + f32(G) * 256.0 + f32(B)) * 0.1);

    var out : VSOut;

    out.position = mvp * vec4f(offsetInTile, 50.0 * height, 1.0);

    // out.position = mvp * vec4f(offsetInTile, 0.0, 1.0);

    out.h = height;
    out.vertex = f32(vertexIndex);
    out.rgba = rgbHeight;
    out.position.z = (out.position.z * 0.5) + 0.5;      // 将z值从[-1,1]映射到[0,1]
    return out;
}

@fragment
fn fsMain(
    in:VSOut 
) -> @location(0) vec4f {
    // let minHeight = -10000.0;
    // let maxHeight = 9000.0;
    // let hNorm = (in.h - minHeight) / (maxHeight - minHeight);
    // return vec4f(hNorm, hNorm, hNorm, 1.0);

    let h = (in.h + 10.0) / 15.0;
    return vec4f(0.3 * h, h, 1 - h, 1.0);
    // let a = in.vertex / 2048.0;
    // return vec4f(a, a, a, 1.0);
    // return in.rgba;
    // return vec4f(0.0, 0.0, 1.0, 1.0);
}