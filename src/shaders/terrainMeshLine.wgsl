struct VSOut {
    @builtin(position) position : vec4f,
    @location(0) uv: vec2f,
}

@group(0) @binding(0) var<storage, read> uvArray : array<f32>;
@group(0) @binding(1) var<uniform> tileSize : u32;
@group(0) @binding(2) var<uniform> sectorSize : u32;
@group(0) @binding(3) var textureAtlas : texture_2d<f32>;
@group(0) @binding(4) var textureAtlas2 : texture_2d<f32>;
@group(1) @binding(0) var<storage, read> mvpArray : array<mat4x4<f32>>;
@group(1) @binding(1) var<storage, read> topLeftArray : array<vec2f>;
@group(1) @binding(2) var<storage, read> scaleArray : array<f32>;
@group(1) @binding(3) var<storage, read> textureIndexArray : array<u32>;
@group(1) @binding(4) var<storage, read> neighborArray : array<i32>;    // sequence of [neighborIndex, levelDiff, edgeIndex, samplingDirIdx]

const eps: f32 = 1e-6;

// Util：bool -> f32（1.0 or 0.0）
fn b2f(b: bool) -> f32 {
    return select(0.0, 1.0, b);
}

fn ceilAdjust(t: f32, intervalNum: u32) -> f32 {
    return ceil(t * f32(intervalNum)) / f32(intervalNum);
}

fn floorAdjust(t: f32, intervalNum: u32) -> f32 {
    return floor(t * f32(intervalNum)) / f32(intervalNum);
}

fn nan() -> f32 {
    let a = 0.0;
    let b = 0.0;
    return a / b;
}


/**
* Direction indices:
*
*  4 | 0 | 5
* ---+---+---
*  2 |-1 | 3
* ---+---+---
*  6 | 1 | 7
*/
fn getDirectionIndex(uv: vec2f) -> i32 {
    // 判断每条边是否命中
    let hitN = abs(uv.y - 0.0) < eps;
    let hitS = abs(uv.y - 1.0) < eps;
    let hitW = abs(uv.x - 0.0) < eps;
    let hitE = abs(uv.x - 1.0) < eps;

    // 对角点掩码
    let hitNW = hitN & hitW;
    let hitNE = hitN & hitE;
    let hitSW = hitS & hitW;
    let hitSE = hitS & hitE;

    // 单边索引掩码（前四个方向）
    let idxN = select(0, 1, hitN & !(hitNW | hitNE));
    let idxS = select(0, 2, hitS & !(hitSW | hitSE));
    let idxW = select(0, 3, hitW & !(hitNW | hitSW));
    let idxE = select(0, 4, hitE & !(hitNE | hitSE));

    // 角点索引掩码（后四个方向）
    let idxNW = select(0, 5, hitNW);
    let idxNE = select(0, 6, hitNE);
    let idxSW = select(0, 7, hitSW);
    let idxSE = select(0, 8, hitSE);

    // 直接累加得到方向索引（只有一条会非零）
    let idx = idxN + idxS + idxW + idxE + idxNW + idxNE + idxSW + idxSE - 1;

    return idx;
}

fn adjustUV(uv: vec2f, instanceIndex: u32) -> vec2f {
    // 判断每条边是否命中
    let hitN = abs(uv.y - 0.0) < eps;
    let hitS = abs(uv.y - 1.0) < eps;
    let hitW = abs(uv.x - 0.0) < eps;
    let hitE = abs(uv.x - 1.0) < eps;

    let idx = getDirectionIndex(uv);

    let dLevel = select(0.0, f32(neighborArray[32 * i32(instanceIndex) + 4 * idx + 1]), idx >= 0);

    let intervalNum = sectorSize / u32(exp2(dLevel));

    // u 分量：仅上下边触发
    let adjustedU = uv.x
        + (ceilAdjust(uv.x, intervalNum) - uv.x) * b2f(hitN)
        + (floorAdjust(uv.x, intervalNum) - uv.x) * b2f(hitS);

    // v 分量：仅左右边触发
    let adjustedV = uv.y
        + (ceilAdjust(uv.y, intervalNum) - uv.y) * b2f(hitW)
        + (floorAdjust(uv.y, intervalNum) - uv.y) * b2f(hitE);

    return vec2f(adjustedU, adjustedV);
}

// Calculate uv in target sample tile
// UV selection rule:
//   n1 = (edgeIndex + n) / ratio, n2 = 1 - n
//   i = -1     → (u1, v1)
//   i ∈ [0,1]  → (u1, v2)
//   i ∈ [2,3]  → (u2, v1)
//   i ∈ [4,7]  → (u2, v2)
fn calcSamplingUV(uv: vec2f, dirIdx: i32, instanceIndex: u32) -> vec2f {
    let levelDiff = select(0.0, f32(neighborArray[32 * i32(instanceIndex) + 4 * dirIdx + 1]), dirIdx >= 0);
    let edgeIndex = select(0.0, f32(neighborArray[32 * i32(instanceIndex) + 4 * dirIdx + 2]), dirIdx >= 0);
    let ratio = f32(exp2(levelDiff));
    let u1 = (f32(edgeIndex) + uv.x) / ratio;
    let v1 = (f32(edgeIndex) + uv.y) / ratio; 
    let u2 = 1.0 - uv.x;
    let v2 = 1.0 - uv.y; 

    let iu = select(0, 1, dirIdx >= 2);
    let iv = select(0, 1, (dirIdx >= 0 && dirIdx < 2) || dirIdx >= 4);

    let u = mix(u1, u2, f32(iu));
    let v = mix(v1, v2, f32(iv));
    return vec2f(u, v);
}

@vertex
fn vsMain(
    @builtin(vertex_index) vertexIndex : u32, 
    @builtin(instance_index) instanceIndex : u32
) -> VSOut {
    let mvp = mvpArray[instanceIndex];

    // Fetch uv in current tile
    let uv = vec2f(uvArray[2 * vertexIndex], uvArray[2 * vertexIndex + 1]);

    // Adjust uv for mesh stitching
    let newUV = adjustUV(uv, instanceIndex);

    // Find out which texture to sample
    let dirIdx = getDirectionIndex(newUV);
    let samplingDirIdx = select(-1, neighborArray[32 * i32(instanceIndex) + 4 * dirIdx + 3], dirIdx >= 0);

    let targetInstanceIdx = select(instanceIndex, u32(neighborArray[32 * i32(instanceIndex) + 4 * samplingDirIdx]), samplingDirIdx >= 0);
    let targetTextureIdx = textureIndexArray[targetInstanceIdx] % 64;
    let atlasIdx = textureIndexArray[targetInstanceIdx] / 64u; // 0 -> textureAtlas, 1 -> textureAtlas2

    // Calculate uv in target tile (not texture)
    let samplingUV = calcSamplingUV(newUV, samplingDirIdx, instanceIndex);

    // Decode elevation from terrain-tgb texture
    let atlasSize = textureDimensions(textureAtlas, 0).x; // 两个图集应当同尺寸
    let localUV = samplingUV * scaleArray[targetInstanceIdx] + topLeftArray[targetInstanceIdx];     // calculate uv in target texture
    let tilesPerRow = u32(atlasSize / tileSize);
    let tileX = targetTextureIdx % u32(tilesPerRow);
    let tileY = targetTextureIdx / u32(tilesPerRow);
    let atlasCoord = vec2<u32>(localUV * f32(tileSize - 1)) + vec2(tileX, tileY) * tileSize;
    let rgb0 : vec4f = textureLoad(textureAtlas, atlasCoord, 0);
    let rgb1 : vec4f = textureLoad(textureAtlas2, atlasCoord, 0);
    let rgbHeight : vec4f = select(rgb0, rgb1, atlasIdx == 1u);
    let R = u32(floor(rgbHeight.r * 256.0));
    let G = u32(floor(rgbHeight.g * 256.0));
    let B = u32(floor(rgbHeight.b * 256.0));

    var height = -10000.0 + ((f32(R) * 65536.0 + f32(G) * 256.0 + f32(B)) * 0.1);

    var out : VSOut;

    let offsetInTile = vec2f(mix(0, 8192, newUV[0]), mix(0, 8192, newUV[1]));
    out.position = mvp * vec4f(offsetInTile, 20 * height, 1.0);

    // out.position = mvp * vec4f(offsetInTile, 0.0, 1.0);
    out.position.z = (out.position.z * 0.5) + 0.5;      // map z-value from [-1,1] to [0,1]
    out.uv = newUV;
    if (height < -9999.0) {
         out.position.z = nan();
    }

    return out;
}

@fragment
fn fsMain(
    in:VSOut,
) -> @location(0) vec4f {
    if (in.uv[0] == 0.0 || in.uv[0] == 1.0 || in.uv[1] == 0.0 || in.uv[1] == 1.0) {
        return vec4f(0.0, 0.5, 0.0, 1.0);
    } 
    return vec4f(0.0, 1.0, 0.0, 1.0);
}