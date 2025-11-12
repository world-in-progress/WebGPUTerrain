@group(0) @binding(0)
var caseTex: texture_2d<u32>;

@group(0) @binding(1)
var<storage, read_write> contourBuffer: array<vec2<f32>>;

@group(0) @binding(2)
var<storage, read_write> contourMeta: array<u32>; // 用于记录每条线的起止索引等

// 每个 case 存储最多两条边连接，-1 表示无效
// e.g. case 1: (0->3), case 2: (0->1)
const lookup : array<vec2<i32>, 16> = array<vec2<i32>, 16>(
    vec2<i32>(-1, -1), // 0: 无穿越
    vec2<i32>(0, 3),   // 1: 下->左
    vec2<i32>(0, 1),   // 2: 下->右
    vec2<i32>(3, 1),   // 3: 左->右
    vec2<i32>(2, 1),   // 4: 上->右
    vec2<i32>(0, 3),   // 5: 下->左（需处理歧义）
    vec2<i32>(0, 2),   // 6: 下->上
    vec2<i32>(3, 2),   // 7: 左->上
    vec2<i32>(3, 2),   // 8: 左->上
    vec2<i32>(0, 2),   // 9: 下->上
    vec2<i32>(0, 1),   // 10: 下->右（需处理歧义）
    vec2<i32>(0, 1),   // 11: 下->右
    vec2<i32>(2, 3),   // 12: 上->左
    vec2<i32>(2, 1),   // 13: 上->右
    vec2<i32>(3, 1),   // 14: 左->右
    vec2<i32>(-1, -1)  // 15: 全满
);


@compute @workgroup_size(1, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let width = textureDimensions(caseTex).x;
    let height = textureDimensions(caseTex).y;

    // 从 (gid.x, gid.y) 像素出发，只追踪一条线
    var x: i32 = i32(gid.x);
    var y: i32 = i32(gid.y);

    var caseVal: i32 = i32(textureLoad(caseTex, vec2<i32>(x, y), 0).r);
    if (caseVal == 0 || caseVal == 15) {
        return; // 空或全满，不存在等值线
    }

    // 初始化
    var inEdge: i32 = lookup[caseVal].x;
    var outEdge: i32 = lookup[caseVal].y;
    if (outEdge < 0) { return; }

    var contourIndex: u32 = 0u; // 当前线在buffer中的偏移
    var count: u32 = 0u;

    // 用于防止死循环
    var loopCount: i32 = 0;

    loop {
        if (loopCount > 5000) { break; } // 安全限制
        loopCount += 1;

        // 写入当前点坐标（像素中心 + 边方向）
        var pos: vec2<f32> = vec2<f32>(f32(x), f32(y));
        contourBuffer[contourIndex + count] = pos;
        count += 1u;

        // 移动到下一像素
        var nx: i32 = x;
        var ny: i32 = y;
        var nextInEdge: i32 = 0;

        switch outEdge {
            case 0: { ny -= 1; nextInEdge = 2; }
            case 1: { nx += 1; nextInEdge = 3; }
            case 2: { ny += 1; nextInEdge = 0; }
            case 3: { nx -= 1; nextInEdge = 1; }
            default: {}
        }

        if (nx < 0 || ny < 0 || nx >= i32(width) || ny >= i32(height)) {
            break; // 越界
        }

        x = nx;
        y = ny;
        caseVal = i32(textureLoad(caseTex, vec2<i32>(x, y), 0).r);
        if (caseVal == 0 || caseVal == 15) {
            break;
        }

        // 根据当前 case 再查 lookup 表
        inEdge = nextInEdge;
        outEdge = lookup[caseVal].y;

        // 闭合检测
        if (count > 3u && nx == i32(gid.x) && ny == i32(gid.y)) {
            break;
        }
    }

    contourMeta[u32(gid.y * width + gid.x)] = count; // 保存线段长度
}
