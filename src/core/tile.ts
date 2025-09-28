import { OverscaledTileID } from './tile_id'
import Actor from '../data/message/actor'
import { createTexture2D } from '../util/glLib'
import { Cancelable } from '../data/types'
import { mat4 } from 'gl-matrix'
import ezStore from './store'

type TileStatus = 'ready' | 'loading' | 'loaded' | 'error' | 'aborted'
const EXTENT = 8192

export class Tile {
    status: TileStatus

    width: number
    height: number
    overscaledTileID: OverscaledTileID
    gpuTexture: GPUTexture | null
    parentTile: Tile | null = null
    u_topLeft: [number, number]
    u_scale: number

    _cancel: Cancelable | null = null
    _actor: Actor | null = null
    gl: WebGL2RenderingContext | null = null
    gpuDevice: GPUDevice | null = null
    bitmap: ImageBitmap | null = null

    constructor(overscaledTileID: OverscaledTileID) {
        this.overscaledTileID = overscaledTileID
        this.width = 1
        this.height = 1
        this.u_topLeft = [0, 0]
        this.u_scale = 1
        this.gpuTexture = null
        this.status = 'ready'
        this.gl = ezStore.get<WebGL2RenderingContext>('gl')
        this.gpuDevice = ezStore.get<GPUDevice>('gpuDevice')
    }

    injectParentTile(parentGPUTexture: GPUTexture, parentBitmap: ImageBitmap, tl: [number, number], scale: number) {
        // injectParentTile(parent: Tile, tl: [number, number], scale: number) {
        // if (parent.status === 'loaded') {
        this.gpuTexture = parentGPUTexture
        this.bitmap = parentBitmap
        this.u_topLeft = tl
        this.u_scale = scale
        // }
    }

    get id() {
        return this.overscaledTileID.key.toString()
    }

    get actor(): Actor {
        if (!this._actor) throw new Error('Actor is null')
        return this._actor
    }

    set actor(actor: Actor) {
        this._actor = actor
    }

    get cancel() {
        if (!this._cancel) throw new Error('cancle is not found')
        return this._cancel
    }

    set cancel(cancel: Cancelable) {
        this._cancel = cancel
    }

    load(tileUrl: string, cb?: () => void) {
        if (this.status === 'loaded') return
        if (this.status === 'loading') return
        if (this.status === 'aborted') return

        this.status = 'loading'
        if (!this.gl) console.warn('tile gl is null')
        if (!this.gpuDevice) console.warn('tile WebGPU device is null')
        let gl = this.gl!
        let device = this.gpuDevice!
        const url = this.overscaledTileID.canonical.url(tileUrl)
        this.cancel = this.actor.send(
            'loadTile',
            {
                uid: this.overscaledTileID.key,
                url: url,
                zoom: this.overscaledTileID.overscaledZ,
            },
            (err, bitmap: ImageBitmap) => {
                if (err) {
                    // console.warn(err)
                    // this.gpuTexture = createTexture2D(
                    //     gl,
                    //     this.width,
                    //     this.height,
                    //     gl.RGBA8,
                    //     gl.RGBA,
                    //     gl.UNSIGNED_BYTE,
                    //     undefined,
                    // )
                    // this.gpuTexture = device.createTexture({
                    //     label: url,
                    //     format: 'rgba32float',
                    //     size: [0, 0],
                    //     usage: GPUTextureUsage.TEXTURE_BINDING |
                    //         GPUTextureUsage.COPY_DST |
                    //         GPUTextureUsage.RENDER_ATTACHMENT,
                    // });
                    this.gpuTexture = null
                    this.status = 'error'
                    return
                }

                this.bitmap = bitmap
                this.width = bitmap.width
                this.height = bitmap.height
                // this.gpuTexture = createTexture2D(
                //     gl,
                //     this.width,
                //     this.height,
                //     gl.RGBA8,
                //     gl.RGBA,
                //     gl.UNSIGNED_BYTE,
                //     bitmap,
                //     gl.LINEAR,
                // )
                this.gpuTexture = device.createTexture({
                    label: url,
                    format: 'rgba8unorm',
                    size: [bitmap.width, bitmap.height],
                    usage: GPUTextureUsage.TEXTURE_BINDING |
                        GPUTextureUsage.COPY_DST |
                        GPUTextureUsage.RENDER_ATTACHMENT,
                });

                device.queue.copyExternalImageToTexture(
                    { source: bitmap, flipY: false },
                    { texture: this.gpuTexture },
                    { width: bitmap.width, height: bitmap.height },
                );

                this.u_topLeft = [0.0, 0.0]
                this.u_scale = 1.0
                this.status = 'loaded'

                cb && cb()
            },
        )
    }

    unload() {
        if (this.status === 'loading') {
            this.cancel.cancel()
        } else if (this.status === 'loaded') {
            // this.gl!.deleteTexture(this.gpuTexture)
            this.gpuTexture?.destroy()
        }
        this.status = 'aborted'

        // this.gpuTexture = null
        this.parentTile = null
        // this._actor = null
        // this._cancel = null
    }

    abort() {
        if (this.status === 'loading') {
            this.cancel.cancel()
        }
    }

    tilePosMatrix(): mat4 {
        let scale, scaledX, scaledY
        const canonical = this.overscaledTileID.canonical
        const posMatrix = mat4.identity(new Float64Array(16) as unknown as mat4)
        const worldSize = ezStore.get<mapboxgl.Map>('map')!.transform.worldSize

        scale = worldSize / Math.pow(2, canonical.z)
        const unwrappedX = canonical.x + Math.pow(2, canonical.z) * this.overscaledTileID.wrap
        scaledX = unwrappedX * scale
        scaledY = canonical.y * scale

        mat4.translate(posMatrix, posMatrix, [scaledX, scaledY, 0])
        mat4.scale(posMatrix, posMatrix, [scale / EXTENT, scale / EXTENT, 1])

        return posMatrix
    }
}
