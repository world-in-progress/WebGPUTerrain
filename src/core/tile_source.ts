import { Tile } from './tile'
import type TileManager from './tile_manager'
import Dispatcher from '../data/message/dispatcher'
import { OverscaledTileID } from './tile_id'
import ezStore from './store'

export type TileSourceType = {
    id: string
    type: 'raster'
    url: string
    tileSize?: number
}

class LRUCache {
    cache: { [key: string]: any }
    keys: string[] // 维护了从少取用到频繁取用排序的key值， 所以遍历的时候建议逆序遍历
    capacity: number
    freeIndices: Set<number> // 维护空闲的纹理索引
    nextIndex: number // 下一个可用的新索引

    constructor(capacity: number) {
        this.capacity = capacity
        this.cache = {}
        this.keys = []
        this.freeIndices = new Set()
        this.nextIndex = 0
    }

    get<T>(key: string): T | null {
        if (key in this.cache) {
            // 如果键存在，将其移动到数组的末尾
            this.keys.splice(this.keys.indexOf(key), 1)
            this.keys.push(key)
            return this.cache[key] as T
        }
        return null
    }

    // 提供insertIndex是因为，无论你是更新已有key的值，还是插入新key，还是在cache满溢时删除最老的key，在atlas中的行为都是更新某一索引的纹理
    // 核心原理是不同于lrucache，atlas中的纹理须尽可能保证位置不变，无法实现与lru相同的重排序行为，因而需在lru中实现纹理索引管理
    put(key: string, value: any, cb?: (shiftKey: string) => void) {
        let insertIndex = -1
        // console.log('--------------')
        // console.log('test', Object.keys(this.cache).length, this.capacity)
        // console.log('free', this.freeIndices.size, this.freeIndices)
        if (key in this.cache) {
            // console.log('branch 1')
            this.keys.splice(this.keys.indexOf(key), 1)
            insertIndex = this.cache[key].textureIndex
        } else if (Object.keys(this.cache).length >= this.capacity) {
            // console.log('branch 2')

            const oldestKey = this.keys.shift()
            insertIndex = this.cache[oldestKey!].textureIndex
            // if (insertIndex == -1) console.log(this.cache[oldestKey!])
            if (oldestKey) {
                delete this.cache[oldestKey]
            }
        } else {
            // console.log('branch 3')

            // 获取第一个空闲索引
            if (this.freeIndices.size > 0) {
                // console.log('branch 3a')

                insertIndex = Math.min(...this.freeIndices)
                this.freeIndices.delete(insertIndex)
            } else {
                // console.log('branch 3b')

                insertIndex = this.nextIndex++
            }
        }
        this.cache[key] = value
        this.keys.push(key)
        // console.log(insertIndex)
        return insertIndex
    }

    abort(key: string) {
        if (key in this.cache) {
            const textureIndex = this.cache[key].textureIndex
            delete this.cache[key]
            this.keys = this.keys.filter((k) => k !== key)
            // 将释放的索引加入空闲集合
            this.freeIndices.add(textureIndex)
        }
    }

    has(key: string) {
        return key in this.cache
    }

    release() {
        this.cache = {}
        this.keys = []
        this.freeIndices.clear()
        this.nextIndex = 0
    }
}

export default class TileSource {
    id: string
    type: 'raster'

    url: string
    tileSize: number = 512
    dispatcher: Dispatcher
    lruCache: LRUCache = new LRUCache(128)  // 64 is not enough for smooth rendering

    atlasSize: number = 4096
    textureAtlas: GPUTexture
    textureAtlas2: GPUTexture

    _tileManager!: TileManager

    constructor(desc: TileSourceType) {
        this.id = desc.id
        this.type = desc.type
        this.url = desc.url
        desc.tileSize && (this.tileSize = desc.tileSize)
        // Object.assign(this, desc)
        this.dispatcher = new Dispatcher(this)

        const device = ezStore.get<GPUDevice>('gpuDevice')
        this.textureAtlas = device!.createTexture({
            label: `texture atlas for ${this.id}`,
            format: 'rgba8unorm',
            size: [this.atlasSize, this.atlasSize],
            usage: GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });

        this.textureAtlas2 = device!.createTexture({
            label: `expansion texture atlas for ${this.id}`,
            format: 'rgba8unorm',
            size: [this.atlasSize, this.atlasSize],
            usage: GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });
    }

    loadTile(tile: OverscaledTileID) {

        if (this.lruCache!.has(tile.key.toString())) return

        const data_tile = new Tile(tile, this.tileSize)
        data_tile.actor = this.dispatcher.actor
        const closestTileInfo = this.findClosestAvailableTile(tile)
        if (closestTileInfo.tile) {
            this.lruCache.get(closestTileInfo.tile.id)
            data_tile.injectParentTile(closestTileInfo.tile.currentTextureIndex, closestTileInfo.tl, closestTileInfo.scale)
        } else {
            // console.log('😢, 燃尽了... 没找到爹地,闪烁一下吧！')
        }

        const insertIndex = this.lruCache.put(data_tile.id, data_tile)
        
        const map = ezStore.get<mapboxgl.Map>('map')
        data_tile.load(this.url, this.textureAtlas, this.textureAtlas2, insertIndex, () => {
            map?.triggerRepaint()
        })
    }

    abortTile(tile: Tile) {
        tile.unload()
        this.lruCache.abort(tile.id)
    }

    coveringTiles(): Tile[] {
        const coveringOZIDs = this._tileManager.coveringTiles

        // coveringOZIDs[0] : the nearest tile for camera
        const nearestOZID = coveringOZIDs[0] // 最近的焦点瓦片

        this.lruCache.keys.forEach((key) => {
            const tile = this.lruCache.get<Tile>(key)!
            if (!tile) return

            const inView = coveringOZIDs.find((ozID) => ozID.key === tile.overscaledTileID.key)

            if (!inView && shouldAbort(tile, nearestOZID)) {
                this.abortTile(tile)
            }
        })

        const tiles: Tile[] = []
        for (const ozID of coveringOZIDs) {
            const tile = this.lruCache.get<Tile>(ozID.key.toString())
            if (tile) tiles.push(tile)
        }
        return tiles
    }

    private findClosestAvailableTile(ozID: OverscaledTileID): {
        tile: Tile | null
        tl: [number, number]
        scale: number
    } {
        const cacheLength = this.lruCache.keys.length
        let closestTile = null
        let tl = [0, 0] as [number, number]
        let scale = 1.0
        for (let i = cacheLength - 1; i >= 0; i--) {
            const key = this.lruCache.keys[i]
            const cachedTile = this.lruCache.cache[key] as Tile

            if (ozID.isChildOf(cachedTile.overscaledTileID) && cachedTile.status === 'loaded') {
                closestTile = cachedTile
                const closestFatherCanonical = closestTile.overscaledTileID.canonical
                const sonCanonical = ozID.canonical

                scale = Math.pow(2, closestFatherCanonical.z - sonCanonical.z)
                tl[0] = (sonCanonical.x * scale) % 1
                tl[1] = (sonCanonical.y * scale) % 1

                break
            }
        }

        return {
            tile: closestTile,
            tl,
            scale,
        }
    }

    remove() {
        this.lruCache.release()
        this.dispatcher.remove()
    }
}

function shouldAbort(tile: Tile | null, nearestOZID: OverscaledTileID): boolean {
    // 当前最近瓦片是 (z=10, x=512, y=512)。
    // 某个瓦片是 (z=8, x=128, y=128)，其缩放到 z=10 后是 (x=512, y=512)，说明和 nearest 完全重合，不应抛弃。
    // 某个瓦片是 (z=8, x=140, y=160)，缩放到 z=10 后是 (x=560, y=640)，和 nearest 差距大于阈值，应抛弃。

    if (!tile) return false

    // 0，1，2级的，没有abort的必要
    if (tile.overscaledTileID.overscaledZ < 3) return false

    const tileID = tile.overscaledTileID
    const zDiff = nearestOZID.overscaledZ - tileID.overscaledZ

    // tile 比 nearest 深太多了，子子子子瓦片，abort
    if (zDiff < -2) return true

    // tile 比 nearest 浅太多了，是老祖宗瓦片，abort
    if (zDiff > 10) return true

    // 缩放 tile 的坐标到 nearestZ 层级
    const scale = Math.pow(2, zDiff)
    const scaledTileX = tileID.canonical.x * scale
    const scaledTileY = tileID.canonical.y * scale

    const dx = scaledTileX - nearestOZID.canonical.x
    const dy = scaledTileY - nearestOZID.canonical.y
    const manhattanDist = Math.abs(dx) + Math.abs(dy)

    // 距离nearestOZID的瓦片曼哈顿距离为 100 以上，abort
    const tolerance = Math.max(100, Math.pow(2, Math.abs(zDiff)) / 2)

    return manhattanDist > tolerance
}
