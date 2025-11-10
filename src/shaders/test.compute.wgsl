@id(0) override BLOCK_SIZE: u32 = 64;

@group(0) @binding(0)
var texture : texture_2d<f32>;

@group(0) @binding(1)
var<storage, read_write> vertices: array<array<vec2f, 500>>;

@group(0) @binding(2)
var<storage, read_write> verNum: array<atomic<u32>>;

@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) gid: vec3u) {

    let textureSize = textureDimensions(texture, 0);
    let startUV = gid.xy * BLOCK_SIZE;
    let endUV = min(startUV + vec2(BLOCK_SIZE), textureSize);
    let gidIndex = gid.y * u32(ceil(f32(textureSize.x) / f32(BLOCK_SIZE))) + gid.x;
    var pointNum = 0;
    for (var y = startUV.y; y < endUV.y; y++) {
        for (var x = startUV.x; x < endUV.x; x++) {
            let uv = vec2u(x, y);
            if (uv.y % 16 == 0) {
                vertices[gidIndex][pointNum] = vec2f(uv) * 2.0 / vec2f(textureSize) - 1.0;
                pointNum += 1;
                atomicAdd(&verNum[gidIndex], 1);
            }
        }
    }
}