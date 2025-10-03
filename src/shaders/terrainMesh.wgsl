struct VSOut {
    @builtin(position) position : vec4f,
    @location(0) h: f32,
}

@group(0) @binding(0) var<storage, read> uvArray : array<f32>;
@group(0) @binding(1) var<uniform> tileSize : u32;
@group(0) @binding(2) var textureAtlas : texture_2d<f32>;
@group(1) @binding(0) var<storage, read> mvpArray : array<mat4x4<f32>>;
@group(1) @binding(1) var<storage, read> topLeftArray : array<vec2f>;
@group(1) @binding(2) var<storage, read> scaleArray : array<f32>;
@group(1) @binding(3) var<storage, read> textureIndexArray : array<u32>;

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

    // Fetch uv in current tile
    let uv = vec2f(uvArray[2 * vertexIndex], uvArray[2 * vertexIndex + 1]);

    let mvp = mvpArray[instanceIndex];
    let topLeft = topLeftArray[instanceIndex];
    let scale = scaleArray[instanceIndex];
    let textureIndex = textureIndexArray[instanceIndex];

    let offsetInTile = vec2f(mix(0, 8192, uv[0]), mix(0, 8192, uv[1]));

    // Decode elevation from terrain-tgb texture
    let atlasSize = textureDimensions(textureAtlas, 0).x;
    let localUV = uv * scale + topLeft;     // calculate uv in current texture
    let tilesPerRow = u32(atlasSize / tileSize);
    let tileX = textureIndex % u32(tilesPerRow);
    let tileY = textureIndex / u32(tilesPerRow);
    let atlasCoord = vec2<u32>(localUV * f32(tileSize - 1)) + vec2(tileX, tileY) * tileSize;
    let rgbHeight : vec4f = textureLoad(textureAtlas, atlasCoord, 0);
    let R = u32(floor(rgbHeight.r * 256.0));
    let G = u32(floor(rgbHeight.g * 256.0));
    let B = u32(floor(rgbHeight.b * 256.0));

    let height = -10000.0 + ((f32(R) * 65536.0 + f32(G) * 256.0 + f32(B)) * 0.1);

    var out : VSOut;

    out.position = mvp * vec4f(offsetInTile, 100.0 * height, 1.0);

    // out.position = mvp * vec4f(offsetInTile, 0.0, 1.0);

    out.h = height;
    out.position.z = (out.position.z * 0.5) + 0.5;      // map z-value from [-1,1] to [0,1]

    return out;
}

@fragment
fn fsMain(
    in:VSOut,
) -> @location(0) vec4f {

    return vec4f(in.h, 0.0, 0.0, 1.0);
}