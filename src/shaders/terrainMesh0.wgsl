struct VSOut {
    @builtin(position) position : vec4f,
    @location(0) h: f32,
}

@group(0) @binding(0) var<storage, read> uvArray : array<f32>;
@group(1) @binding(0) var<uniform> mvp : mat4x4<f32>;
@group(1) @binding(1) var<uniform> topLeft : vec2f;
@group(1) @binding(2) var<uniform> scale : f32;
@group(1) @binding(3) var tileTexture : texture_2d<f32>;

const PI = 3.141592653;

fn nan() -> f32 {
    let a = 0.0;
    let b = 0.0;
    return a / b;
}

fn altitude2Mercator(lat : f32, alt : f32) -> f32 {
    let earthRadius = 6371008.8;
    let earthCircumference = 2.0 * PI * earthRadius;
    return alt / earthCircumference * cos(lat * PI / 180.0);
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex : u32) -> VSOut {

    // Fetch uv in current tile
    let uv = vec2f(uvArray[2 * vertexIndex], uvArray[2 * vertexIndex + 1]);

    let offsetInTile = vec2f(mix(0, 8192, uv[0]), mix(0, 8192, uv[1]));

    // Decode elevation from terrain-tgb texture
    let texSize = textureDimensions(tileTexture, 0);
    let uvInTexture = uv * scale + topLeft;     // calculate uv in current texture
    let texcoord = vec2<i32>(i32(uvInTexture.x * f32(texSize.x - 1)), i32(uvInTexture.y * f32(texSize.y - 1))); 
    let rgbHeight : vec4f = textureLoad(tileTexture, texcoord, 0);
    let R = u32(floor(rgbHeight.r * 256.0));
    let G = u32(floor(rgbHeight.g * 256.0));
    let B = u32(floor(rgbHeight.b * 256.0));

    let height = -10000.0 + ((f32(R) * 65536.0 + f32(G) * 256.0 + f32(B)) * 0.1);

    var out : VSOut;

    out.position = mvp * vec4f(offsetInTile, 20.0 * height, 1.0);

    // out.position = mvp * vec4f(offsetInTile, 0.0, 1.0);

    out.h = height;
    out.position.z = (out.position.z * 0.5) + 0.5;      // map z-value from [-1,1] to [0,1]

    if (height < -9999.0) {
        out.position.z = nan();
    }

    return out;
}

@fragment
fn fsMain(
    in:VSOut,
) -> @location(0) vec4f {

    return vec4f(in.h, 0.0, 0.0, 1.0);
}