// tileTopology.ts
// TypeScript implementation of the requested tile-topology algorithm.
// Input tile type and output neighbor info definitions:

type Tile = {
  z: number; // level
  x: number; // column
  y: number; // row (y-axis down)
};

type NeighborInfo = {
  neighborIndex: number; // 邻居瓦片在原瓦片数组中的索引值，-1表示无邻居
  levelDiff: number; // -1 for "one or more finer tiles" per your rule
  edgeIndex: number;  // 小边在大边上所处的位置索引(默认为0)
};

// order: N, S, W, E, NW, NE, SW, SE
const DIRS: Array<{ dx: number; dy: number; name: string }> = [
  { dx: 0, dy: -1, name: "N" },
  { dx: 0, dy: 1, name: "S" },
  { dx: -1, dy: 0, name: "W" },
  { dx: 1, dy: 0, name: "E" },
  { dx: -1, dy: -1, name: "NW" },
  { dx: 1, dy: -1, name: "NE" },
  { dx: -1, dy: 1, name: "SW" },
  { dx: 1, dy: 1, name: "SE" },
];

function keyXY(x: number, y: number) {
  return `${x},${y}`;
}

/**
 * Compute neighbors per tile.
 * - tiles: input array of tiles with z,x,y
 * - returns Map from tile index -> NeighborInfo[8] (order as DIRS)
 */
function computeTileNeighbors(tiles: Tile[]) {
  // Build per-level maps for quick lookup: level -> Map<"x,y", Tile>
  const levelMap: Map<number, Map<string, Tile>> = new Map();
  // tile object -> index 映射，供 neighborIndex 使用
  const tileToIndex: Map<Tile, number> = new Map();
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (!levelMap.has(t.z)) levelMap.set(t.z, new Map());
    levelMap.get(t.z)!.set(keyXY(t.x, t.y), t);
    tileToIndex.set(t, i);
    if (t.z < minZ) minZ = t.z;
    if (t.z > maxZ) maxZ = t.z;
  }

  // helper: lookup tile at exact level and coordinates
  function lookupExact(z: number, x: number, y: number): Tile | undefined {
    const m = levelMap.get(z);
    if (!m) return undefined;
    return m.get(keyXY(x, y));
  }

  // helper: get neighbor index by tile object
  function getNeighborIndexByTile(t: Tile | undefined): number {
    if (!t) return -1;
    return tileToIndex.get(t) ?? -1;
  }

  // helper: return integer bounds [min,max) in units of 1/2^Zmax for tile (z,x,y)
  // expressed as integers: [xmin, xmax) where xmax exclusive
  function boundsInt(tile: Tile, Zmax: number): { xmin: number; xmax: number; ymin: number; ymax: number } {
    const shift = Zmax - tile.z;
    if (shift >= 0) {
      // finer grid (multiply)
      const factor = 1 << shift;
      return {
        xmin: tile.x * factor,
        xmax: (tile.x + 1) * factor,
        ymin: tile.y * factor,
        ymax: (tile.y + 1) * factor,
      };
    } else {
      // Zmax < tile.z shouldn't happen because Zmax computed as max, but keep safe
      const factor = 1 << (-shift);
      // when downscaling, map to floor; but we avoid this path generally
      return {
        xmin: Math.floor(tile.x / factor),
        xmax: Math.floor((tile.x + 1) / factor),
        ymin: Math.floor(tile.y / factor),
        ymax: Math.floor((tile.y + 1) / factor),
      };
    }
  }

  // intersection dims on integer grid
  function intersectionDims(
    a: { xmin: number; xmax: number; ymin: number; ymax: number },
    b: { xmin: number; xmax: number; ymin: number; ymax: number }
  ) {
    const ixmin = Math.max(a.xmin, b.xmin);
    const ixmax = Math.min(a.xmax, b.xmax);
    const iymin = Math.max(a.ymin, b.ymin);
    const iymax = Math.min(a.ymax, b.ymax);
    const w = Math.max(0, ixmax - ixmin);
    const h = Math.max(0, iymax - iymin);
    return { w, h, ixmin, ixmax, iymin, iymax };
  }

  // For each tile we produce NeighborInfo[8]
  const result: Map<number, NeighborInfo[]> = new Map();

  // Precompute sorted list of levels for iteration
  // (removed) const levels = Array.from(levelMap.keys()).sort((a, b) => a - b);

  for (const tile of tiles) {
    const neighbors: NeighborInfo[] = [];

    // 计算边索引的工具：仅对边方向且 levelDiff>=0 生效
    function computeEdgeIndexFor(dir: { dx: number; dy: number; name: string }, self: Tile, other: Tile): number {
      // 仅边方向
      if (!((dir.dx === 0) !== (dir.dy === 0))) return 0;
      const levelDiff = self.z - other.z; // >=0 表示对方更粗或同级
      if (levelDiff < 0) return 0; // finer 情况不计算
      const factor = 1 << levelDiff; // 2^levelDiff，levelDiff==0 -> 1
      if (dir.dx === 0) {
        // N 或 S，沿 x 方向划分
        const idx = ((self.x % factor) + factor) % factor;
        return idx;
      } else {
        // W 或 E，沿 y 方向划分（y 向下增长，索引从上到下 0..）
        const idx = ((self.y % factor) + factor) % factor;
        return idx;
      }
    }

    for (const dir of DIRS) {
      const nx_same = tile.x + dir.dx;
      const ny_same = tile.y + dir.dy;

      // 1) try same-level exact neighbor
      const same = lookupExact(tile.z, nx_same, ny_same);
      if (same) {
        const edgeIdx = (dir.dx === 0 || dir.dy === 0) ? 0 : 0; // 同级边邻接时索引恒为0
        neighbors.push({ 
          neighborIndex: getNeighborIndexByTile(same),
          levelDiff: 0, 
          edgeIndex: edgeIdx
        });
        continue;
      }

      // 2) try coarser levels (closest coarser first) -> z' from tile.z -1 down to minZ
      let foundCoarser: Tile | null = null;
      let coarserZ: number | null = null;
      for (let zc = tile.z - 1; zc >= minZ; zc--) {
        // map the (nx_same, ny_same) coordinate at fine level tile.z to coarse coords at zc
        const factor = 1 << (tile.z - zc); // >=2
        const cx = Math.floor(nx_same / factor);
        const cy = Math.floor(ny_same / factor);
        const cand = lookupExact(zc, cx, cy);
        if (cand) {
          // verify geometric relation: intersection should be proper (edge or corner depending on dir)
          // we accept coarser if intersection between tile and cand at Zmax is non-empty and
          // conforms to adjacency semantics:
          const Zmax = Math.max(tile.z, cand.z);
          const aBounds = boundsInt(tile, Zmax);
          const bBounds = boundsInt(cand, Zmax);
          const inter = intersectionDims(aBounds, bBounds);
          // For cardinal directions (dx==0 xor dy==0): expect positive length in one axis and zero in the other (edge)
          // For diagonal: require intersection to be a single point (width==0 && height==0 and boundaries equal)
          if (dir.dx === 0 || dir.dy === 0) {
            // cardinal
            if ((inter.w > 0 && inter.h === 0) || (inter.w === 0 && inter.h > 0)) {
              // it's an edge contact (depending on coordinate transforms, either w>0 h==0 or vice versa)
              foundCoarser = cand;
              coarserZ = zc;
              break; // nearest coarser is acceptable
            } else {
              // not an edge contact, continue searching coarser
              continue;
            }
          } else {
            // diagonal: must be point-only intersection
            if (inter.w === 0 && inter.h === 0) {
              // ensure the boundaries meet: i.e., the corner point is exactly shared:
              // equivalently, the max of mins equals min of maxs in both axes
              const meetsX = Math.max(aBounds.xmin, bBounds.xmin) === Math.min(aBounds.xmax, bBounds.xmax);
              const meetsY = Math.max(aBounds.ymin, bBounds.ymin) === Math.min(aBounds.ymax, bBounds.ymax);
              if (meetsX && meetsY) {
                foundCoarser = cand;
                coarserZ = zc;
                break;
              }
            }
            // otherwise continue
          }
        }
      }
      if (foundCoarser && coarserZ !== null) {
        const edgeIdx = (dir.dx === 0 || dir.dy === 0) ? computeEdgeIndexFor(dir, tile, foundCoarser) : 0;
        neighbors.push({ 
          neighborIndex: getNeighborIndexByTile(foundCoarser),
          levelDiff: tile.z - coarserZ, 
          edgeIndex: edgeIdx
        });
        continue;
      }

      // 3) check existence of any finer tile(s) that touch the adjacency region.
      // If ANY finer tile (z' > tile.z) intersects adjacency area, rule says set levelDiff = -1 and neighborId = null.
      // We'll stop early on first found.
      let foundAnyFiner = false;
      for (let zf = tile.z + 1; zf <= maxZ; zf++) {
        const factor = 1 << (zf - tile.z); // >=2
        // compute candidate range in finer coords that could touch the neighbor cell (nx_same, ny_same) in fine coords:
        // a cell at fine level tile.z located at (nx_same, ny_same) maps to a block of finer coords:
        // x range [nx_same * factor, (nx_same+1)*factor)
        const fx0 = nx_same * factor;
        const fx1 = (nx_same + 1) * factor; // exclusive
        const fy0 = ny_same * factor;
        const fy1 = (ny_same + 1) * factor;
        // iterate the candidate finer tile coordinates and check if any exist in levelMap[zf]
        const mapF = levelMap.get(zf);
        if (!mapF) continue;
        // clamp loops - but usually factor small; still protect extreme loops by breaking if too big:
        const maxIter = 1 << 12; // guard: avoid pathological huge loops (4096)
        const cntX = fx1 - fx0;
        const cntY = fy1 - fy0;
        if (cntX * cntY > maxIter) {
          // If too many finer tiles to check (rare in typical tile levels),
          // we can instead check intersection via a precomputed spatial index.
          // For now, conservatively mark foundAnyFiner = true if levelMap[zf] non-empty (fallback).
          // That is safe but conservative: may produce -1 when actually no finer touches.
          foundAnyFiner = true;
          break;
        }
        outerFinerCheck: for (let tx = fx0; tx < fx1; tx++) {
          for (let ty = fy0; ty < fy1; ty++) {
            if (mapF.has(keyXY(tx, ty))) {
              // verify geometry intersection is edge/corner depending on dir
              const cand = mapF.get(keyXY(tx, ty))!;
              const Zmax = Math.max(tile.z, cand.z);
              const aBounds = boundsInt(tile, Zmax);
              const bBounds = boundsInt(cand, Zmax);
              const inter = intersectionDims(aBounds, bBounds);
              // adjacency desired: for cardinal -> edge contact (w>0 && h==0 OR w==0 && h>0)
              // for diagonal -> point contact
              if (dir.dx === 0 || dir.dy === 0) {
                if ((inter.w > 0 && inter.h === 0) || (inter.w === 0 && inter.h > 0)) {
                  foundAnyFiner = true;
                  break outerFinerCheck;
                }
              } else {
                if (inter.w === 0 && inter.h === 0) {
                  const meetsX = Math.max(aBounds.xmin, bBounds.xmin) === Math.min(aBounds.xmax, bBounds.xmax);
                  const meetsY = Math.max(aBounds.ymin, bBounds.ymin) === Math.min(aBounds.ymax, bBounds.ymax);
                  if (meetsX && meetsY) {
                    foundAnyFiner = true;
                    break outerFinerCheck;
                  }
                }
              }
            }
          }
        }
        if (foundAnyFiner) break;
      } // end finer loop

      if (foundAnyFiner) {
        // per rule: when adjacent finer tiles exist (possibly >1)
        neighbors.push({ neighborIndex: -1, levelDiff: 0, edgeIndex: 0 });
        continue;
      }

      // 4) no neighbor found
      neighbors.push({ neighborIndex: -1, levelDiff: 0, edgeIndex: 0 });
    } // end each DIR

    // 结果键直接用瓦片在数组中的索引
    result.set(tileToIndex.get(tile)!, neighbors);
  } // end each tile

  return result;
}



/** 将 candidate（-1 表示 self，或 0-7）映射到对应的 corner index (4-7) */
function mapCandidateToCorner(candidate: number, cornerDir: number): number {
  /** 方向到格子中心坐标映射（相对于中心格子） */
  const DIR_COORDS: Record<number, [number, number]> = {
    0: [0, -1], // N
    1: [0, 1],  // S
    2: [-1, 0], // W
    3: [1, 0],  // E
    4: [-1, -1],// NW
    5: [1, -1], // NE
    6: [-1, 1], // SW
    7: [1, 1],  // SE
  }

  /** 角点（对应四个corner dir）的交点坐标（中心网格角点坐标） */
  const CORNER_INTERSECTION: Record<number, [number, number]> = {
    4: [-0.5, -0.5], // NW
    5: [0.5, -0.5],  // NE
    6: [-0.5, 0.5],  // SW
    7: [0.5, 0.5],   // SE
  }

  const intersection = CORNER_INTERSECTION[cornerDir]
  const candCoord = candidate === -1 ? [0, 0] : DIR_COORDS[candidate]

  // dx, dy 相对关系（- 表示小于交点坐标，+ 表示大于交点坐标）
  const dx = candCoord[0] > intersection[0] ? 1 : -1
  const dy = candCoord[1] > intersection[1] ? 1 : -1

  // 映射 (dx,dy) -> corner index
  if (dx === -1 && dy === -1) return 4 // NW
  if (dx === 1 && dy === -1) return 5  // NE
  if (dx === -1 && dy === 1) return 6  // SW
  return 7 // (dx === 1 && dy === 1) => SE
}


/**
 * 基于网格邻居信息计算实际采样方向索引。
 * 
 * 每个网格拥有 8 个方向的邻居（N, S, W, E, NW, NE, SW, SE），
 * 每个邻居包含 neighborIndex 与 levelDiff 两个属性：
 * - neighborIndex = -1 表示该方向无邻居；
 * - levelDiff 表示当前网格与邻居间的层级差。
 * 
 * 计算目标：生成一个长度为 8 的数组，数组每个元素为实际采样的方向索引（0–7 或 -1），
 * 其中 -1 表示采样自身。
 * 
 * -----------------------
 * 规则 1：四个主方向（N, S, W, E）
 * -----------------------
 * (1) 若 neighborIndex = -1，说明该方向无邻居或层级更小，直接采样自身，返回 -1；
 * (2) 若 levelDiff = 0，表示该方向网格同级，此时遵循“左、上优先”；
 * (3) 若 levelDiff > 0，表示邻居层级更高，直接选用邻居网格，返回对应方向索引。
 * 
 * -----------------------
 * 规则 2：四个角点方向（NW, NE, SW, SE）
 * -----------------------
 * 对于每个角点方向，取其相邻的三个方向：
 *   NW ← (N, W, NW)
 *   NE ← (N, E, NE)
 *   SW ← (S, W, SW)
 *   SE ← (S, E, SE)
 * 
 * 首先求取这三个方向中有效邻居（neighborIndex ≠ -1）的 levelDiff 最大值。
 * 
 * (1) 若最大值 = 0：
 *    - 候选集合为“自身(-1)”与这些方向中 levelDiff = 0 的邻居；
 *    - 由于这些网格与自身形成一个十字交叉，为保证角点一致采样，
 *      采用全局优先级序列 NW > NE > SW > SE；
 *    - 将候选映射到对应象限后，选取优先级最高的方向；
 *      若最终选到自身则返回 -1。
 * 
 * (2) 若最大值 > 0：
 *    - 候选集合为三个方向中 levelDiff 等于最大值的邻居；
 *    - 若有多个并列，则同样按全局优先级 NW > NE > SW > SE 选取。
 * 
 * (3) 若所有邻居 neighborIndex = -1，则该角点采样自身，返回 -1。
 * 
 * -----------------------
 * 方向索引约定
 * -----------------------
 * N=0, S=1, W=2, E=3, NW=4, NE=5, SW=6, SE=7, 自身=-1。
 * 
 * @param neighbors 长度为8的邻居数组 (N, S, W, E, NW, NE, SW, SE)
 * @returns 长度为8的采样索引数组
 */
function computeSamplingIndices(neighbors: NeighborInfo[]): number[] {
  if (neighbors.length !== 8) {
    throw new Error("neighbors 数组必须有8个元素")
  }

  const result = new Array(8).fill(-1)

  // ---- 前四个方向 N,S,W,E ----
  for (const dir of [0, 1, 2, 3]) {
    const { neighborIndex, levelDiff } = neighbors[dir]
    if (neighborIndex === -1) {
      result[dir] = -1 // 采样自身
    } else if (levelDiff === 0) {
      // N 和 W 选邻居；S 和 E 采样自身
      if (dir === 0 || dir === 2) {
        result[dir] = dir
      } else {
        result[dir] = -1
      }
    } else {
      result[dir] = dir // levelDiff > 0 直接选邻居
    }
  }

  // ---- 四个角点 NW, NE, SW, SE ----
  const cornerGroups = [
    { dir: 4, check: [0, 2, 4] }, // NW ← N,W,NW
    { dir: 5, check: [0, 3, 5] }, // NE ← N,E,NE
    { dir: 6, check: [1, 2, 6] }, // SW ← S,W,SW
    { dir: 7, check: [1, 3, 7] }, // SE ← S,E,SE
  ]

  /** 优先级：NW > NE > SW > SE */
  const CORNER_PRIORITY = [4, 5, 6, 7]

  for (const { dir, check } of cornerGroups) {
    // 候选中去掉 neighborIndex=-1
    const valid = check.filter(i => neighbors[i].neighborIndex !== -1)
    if (valid.length === 0) {
      result[dir] = -1
      continue
    }

    // 最大层级差
    const maxDiff = Math.max(...valid.map(i => neighbors[i].levelDiff))

    // 构建 candidates：
    // - 若 maxDiff === 0：候选是 自身(-1) + 有 levelDiff===0 的那些邻居（且 neighborIndex != -1）
    // - 若 maxDiff  > 0：候选是那些 levelDiff === maxDiff 的邻居（且 neighborIndex != -1）
    let candidates: number[]
    if (maxDiff === 0) {
      const sameLevel = valid.filter(i => neighbors[i].levelDiff === 0)
      candidates = [-1, ...sameLevel]
    } else {
      candidates = valid.filter(i => neighbors[i].levelDiff === maxDiff)
    }

    // 将 candidates 映射到 corner indices（4..7），再按全局优先级选择第一个命中的 corner
    const mapped = new Map<number, number[]>() // cornerIndex -> 原候选数组
    for (const c of candidates) {
      const cornerIdx = mapCandidateToCorner(c, dir)
      if (!mapped.has(cornerIdx)) mapped.set(cornerIdx, [])
      mapped.get(cornerIdx)!.push(c)
    }

    // 按全局角点优先级选第一个存在的 corner
    let chosenCandidate: number | null = null
    for (const cornerIdx of CORNER_PRIORITY) {
      if (mapped.has(cornerIdx)) {
        // mapped.get(cornerIdx) 是一组原候选（通常只有一个）
        const group = mapped.get(cornerIdx)!
        // 若该组包含非 -1 的候选，优先返回非 -1（即邻居）；否则返回 -1
        const neighborChoice = group.find(x => x !== -1)
        chosenCandidate = neighborChoice !== undefined ? neighborChoice : group[0]
        break
      }
    }

    result[dir] = chosenCandidate === null ? -1 : chosenCandidate
  }

  return result
}

export { computeTileNeighbors, computeSamplingIndices }