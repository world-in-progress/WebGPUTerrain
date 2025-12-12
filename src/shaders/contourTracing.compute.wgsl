const BLOCK_SIZE: u32 = 32;

@group(0) @binding(0)
var caseTex: texture_2d<u32>;

@group(0) @binding(1)
var<storage, read_write> contourBuffer: array<array<vec2f, 500>>;

@group(0) @binding(2)
var<storage, read_write> contourMeta: array<array<u32, 50>>; // 用于记录每条线的起止索引等

@group(0) @binding(3)
var<storage, read_write> visitedBuffer: array<array<u32, BLOCK_SIZE * BLOCK_SIZE>>; // 访问位图：每像素1个u32，仅低4位有效（bit0=下, bit1=右, bit2=上, bit3=左）

@group(0) @binding(4)
var<storage, read_write> blockIndexBuffer: array<u32>;

// 边编号：0=下，1=右，2=上，3=左
// 每个 case 至多两对边（两条独立线段），-1 表示无效
const pairA : array<vec2<i32>, 16> = array<vec2<i32>, 16>(
    vec2<i32>(-1, -1), // 0
    vec2<i32>(0, 3),   // 1: 下<->左
    vec2<i32>(0, 1),   // 2: 下<->右
    vec2<i32>(3, 1),   // 3: 左<->右
    vec2<i32>(2, 1),   // 4: 上<->右
    vec2<i32>(0, 1),   // 5: 下<->左（第一段）
    vec2<i32>(0, 2),   // 6: 下<->上
    vec2<i32>(3, 2),   // 7: 左<->上
    vec2<i32>(3, 2),   // 8: 左<->上
    vec2<i32>(0, 2),   // 9: 下<->上
    vec2<i32>(3, 0),   // 10: 下<->右（第一段）
    vec2<i32>(2, 1),   // 11: 下<->右
    vec2<i32>(1, 3),   // 12: 上<->左
    vec2<i32>(0, 1),   // 13: 上<->右
    vec2<i32>(3, 0),   // 14: 左<->右
    vec2<i32>(-1, -1)  // 15
);

const pairB : array<vec2<i32>, 16> = array<vec2<i32>, 16>(
    vec2<i32>(-1, -1), // 0
    vec2<i32>(-1, -1), // 1
    vec2<i32>(-1, -1), // 2
    vec2<i32>(-1, -1), // 3
    vec2<i32>(-1, -1), // 4
    vec2<i32>(2, 3),   // 5: 上<->右（第二段）
    vec2<i32>(-1, -1), // 6
    vec2<i32>(-1, -1), // 7
    vec2<i32>(-1, -1), // 8
    vec2<i32>(-1, -1), // 9
    vec2<i32>(1, 2),   // 10: 左<->上（第二段）
    vec2<i32>(-1, -1), // 11
    vec2<i32>(-1, -1), // 12
    vec2<i32>(-1, -1), // 13
    vec2<i32>(-1, -1), // 14
    vec2<i32>(-1, -1)  // 15
);

fn oppositeEdge(e: i32) -> i32 {
    switch e {
        case 0: { return 2; }
        case 1: { return 3; }
        case 2: { return 0; }
        case 3: { return 1; }
        default: { return -1; }
    }
}

fn edgeBelongsToCase(caseVal: i32, e: i32) -> bool {
    let a = pairA[caseVal];
    let b = pairB[caseVal];
    return (a.x == e || a.y == e) || (b.x == e || b.y == e);
}

// 给定 case 和进入边 inEdge，返回对应的离开边；若不存在，返回 -1
fn nextOutEdge(caseVal: i32, inEdge: i32) -> i32 {
    let a = pairA[caseVal];
    let b = pairB[caseVal];
    if (a.x >= 0) {
        if (inEdge == a.x) { return a.y; }  // 判断edge属于哪个pair，若在pairA内则返回pairA的另一端
        if (inEdge == a.y) { return a.x; }
    }
    if (b.x >= 0) {
        if (inEdge == b.x) { return b.y; }
        if (inEdge == b.y) { return b.x; }
    }
    // 如果没有明确的进入边，且只有一对，则返回那一对的某一端（用于启动）
    if (inEdge < 0) {
        if (a.x >= 0) { return a.y; }
        if (b.x >= 0) { return b.y; }
    }
    return -1;
}

fn edgePoint(cellX: i32, cellY: i32, e: i32) -> vec2<f32> {
    // 使用边中点（像素网格坐标系）
    switch e {
        case 0: { return vec2<f32>(f32(cellX) + 0.5, f32(cellY) + 0.0); } // 下
        case 1: { return vec2<f32>(f32(cellX) + 1.0, f32(cellY) + 0.5); } // 右
        case 2: { return vec2<f32>(f32(cellX) + 0.5, f32(cellY) + 1.0); } // 上
        case 3: { return vec2<f32>(f32(cellX) + 0.0, f32(cellY) + 0.5); } // 左
        default: { return vec2<f32>(f32(cellX), f32(cellY)); }
    }
}


@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {

    let dims = textureDimensions(caseTex);

    let blockIdx = blockIndexBuffer[gid.x];
    let blockX = blockIdx % u32(ceil(f32(dims.x) / f32(BLOCK_SIZE)));
    let blockY = blockIdx / u32(ceil(f32(dims.x) / f32(BLOCK_SIZE)));

    let startUV = vec2i(i32(blockX * BLOCK_SIZE), i32(blockY * BLOCK_SIZE));
    let endUV = vec2i(min(startUV + vec2(i32(BLOCK_SIZE)), vec2i(dims)));

    let gidIndex = blockY * u32(ceil(f32(dims.x) / f32(BLOCK_SIZE))) + blockX;
    
    let width = i32(endUV.x - startUV.x);   // 常规情况下等于BLOCK_SIZE, 考虑边界情况
    let height = i32(endUV.y - startUV.y);

    // 清空访问位图（visitedBuffer），仅用低4位
    for (var iy: i32 = 0; iy < height; iy += 1) {
        for (var ix: i32 = 0; ix < width; ix += 1) {
            let idx: u32 = u32(iy * width + ix);
            visitedBuffer[gidIndex][idx] = 0u;
        }
    }

    var writeIndex: u32 = 0u;
    var numContours: u32 = 0u;

    // 遍历当前block所有cell以及其四条边，发现未访问的边则启动追踪
    for (var y: i32 = 0; y < height; y += 1) {
        for (var x: i32 = 0; x < width; x += 1) {
            let caseVal: i32 = i32(textureLoad(caseTex, vec2<i32>(startUV.x + x, startUV.y + y), 0).r);
            if (caseVal == 0 || caseVal == 15) {
                continue;
            }

            for (var startEdge: i32 = 0; startEdge < 4; startEdge = startEdge + 1) {
                if (!edgeBelongsToCase(caseVal, startEdge)) { continue; }
                let metaIdx: u32 = u32(y * width + x);
                let visitedMask: u32 = visitedBuffer[gidIndex][metaIdx];  // 低4位是像素四条边的访问标记
                // 把第startEdge位设为1，如0100，然后与visitedMask按位与运算，判断startEdge是否已访问
                if ((visitedMask & (1u << u32(startEdge))) != 0u) { continue; }

                let contourStart: u32 = writeIndex;
                var contourLen: u32 = 0u;

                var cx: i32 = x;
                var cy: i32 = y;
                var curCase: i32 = caseVal;
                var inEdge: i32 = startEdge;
                var outEdge: i32 = nextOutEdge(curCase, inEdge);
                if (outEdge < 0) {
                    // 若无法从指定边进入，则使用默认一对尝试（是否需要？）
                    outEdge = nextOutEdge(curCase, -1);
                    if (outEdge < 0) { continue; }
                    inEdge = outEdge;
                    outEdge = nextOutEdge(curCase, inEdge);
                    if (outEdge < 0) { continue; }
                }

                let startCellX = cx;
                let startCellY = cy;
                let startInEdge = inEdge;

                var guard: i32 = 0;
                loop {
                    // if (guard > 200000) { break; }
                    guard = guard + 1;

                    let p = edgePoint(startUV.x + cx, startUV.y + cy, outEdge);
                    var normalizedP = p * 2.0 / vec2f(dims) - 1.0;
                    normalizedP.y = -normalizedP.y;
                    contourBuffer[gidIndex][writeIndex] = normalizedP;
                    writeIndex += 1u;
                    contourLen += 1u;

                    // 标记当前 cell 的 in/out 边访问
                    let cellIdx: u32 = u32(cy * width + cx);
                    var m: u32 = visitedBuffer[gidIndex][cellIdx];
                    m = m | (1u << u32(inEdge));
                    m = m | (1u << u32(outEdge));
                    visitedBuffer[gidIndex][cellIdx] = m;

                    // 前进到相邻 cell
                    var nx: i32 = cx;
                    var ny: i32 = cy;
                    var nextIn: i32 = oppositeEdge(outEdge);
                    switch outEdge {
                        case 0: { ny = ny - 1; }
                        case 1: { nx = nx + 1; }
                        case 2: { ny = ny + 1; }
                        case 3: { nx = nx - 1; }
                        default: {}
                    }
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) { break; }

                    cx = nx;
                    cy = ny;
                    curCase = i32(textureLoad(caseTex, vec2<i32>(startUV.x + cx, startUV.y + cy), 0).r);
                    if (curCase == 0 || curCase == 15) { break; }

                    inEdge = nextIn;
                    outEdge = nextOutEdge(curCase, inEdge);
                    if (outEdge < 0) { break; }

                    // 闭合检测
                    if (cx == startCellX && cy == startCellY && inEdge == startInEdge && contourLen > 2u) {
                        // TODO: 标记闭合
                        break;
                    }
                }

                // 将本条线的 (start, length) 写入 meta：从索引 1 开始，每条线两项
                let base: u32 = 1u + numContours * 2u;
                contourMeta[gidIndex][base] = contourStart;
                contourMeta[gidIndex][base + 1u] = contourLen;
                numContours += 1u;
            }
        }
    }

    // 总条数
    contourMeta[gidIndex][0] = numContours;
}
