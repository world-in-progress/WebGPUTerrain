import terrainMeshShader from '../shaders/terrainMesh.wgsl?raw'
import terrainMeshLineShader from '../shaders/terrainMeshLine.wgsl?raw'
import TileManager from '../core/tile_manager'
import TileSource from '../core/tile_source'
import plane from '../util/plane'
import { mat4 } from 'gl-matrix'
import { computeTileNeighbors, computeSamplingIndices } from '../core/tile_topology'
import { TimingHelper, NoTimingHelper } from '../util/timingHelper'

export class TerrainRenderer {

    private device: GPUDevice

    private renderTexture: GPUTexture
    private depthTexture: GPUTexture

    private tileSource: TileSource
    private tileManager: TileManager

    private terrainPipeline!: GPURenderPipeline
    private terrainLinePipeline!: GPURenderPipeline

    private indexBuffer!: GPUBuffer
    private lineIndexBuffer!: GPUBuffer
    private mvpBuffer!: GPUBuffer
    private topLeftBuffer!: GPUBuffer
    private scaleBuffer!: GPUBuffer
    private textureIndexBuffer!: GPUBuffer
    private neighborDataBuffer!: GPUBuffer

    private terrainMeshRenderGroup!: GPUBindGroup
    private terrainLineRenderGroup!: GPUBindGroup

    private indexCount: number = 0
    private sectorSize: number = 32

    private timingHelper!: TimingHelper
    private noTimingHelper!: NoTimingHelper


    private constructor(device: GPUDevice, renderTexture: GPUTexture, depthTexture: GPUTexture, tileSource: TileSource, tileManager: TileManager) {
        this.device = device
        this.tileSource = tileSource
        this.tileManager = tileManager
        this.renderTexture = renderTexture
        this.depthTexture = depthTexture
    }

    static create(device: GPUDevice, renderTexture: GPUTexture, depthTexture: GPUTexture, tileSource: TileSource, tileManager: TileManager) {

        const t = new TerrainRenderer(device, renderTexture, depthTexture, tileSource, tileManager)

        t.terrainPipeline = device.createRenderPipeline({
            label: 'terrain mesh pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: terrainMeshShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: terrainMeshShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: 'rgba16float' }]
            },
            primitive: {
                topology: 'triangle-list',
            },
            depthStencil: {
                format: "depth24plus",
                depthWriteEnabled: true,
                depthCompare: "less",
            },
        })

        t.terrainLinePipeline = device.createRenderPipeline({
            label: 'terrain line pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: terrainMeshLineShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: terrainMeshLineShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: 'rgba16float' }]
            },
            primitive: {
                topology: 'line-list',
            },
            depthStencil: {
                format: "depth24plus",
                depthWriteEnabled: true,
                depthCompare: "always",
            },
        })

        const { positions, indices } = plane(Math.log2(t.sectorSize))
        const positionArray = new Float32Array(positions)
        const indexArray = new Uint16Array(indices)
        const tileSizeArray = new Uint32Array([t.tileSource.tileSize])
        const sectorSizeArray = new Uint32Array([t.sectorSize])

        const lineIndices = [];
        for (let i = 0; i < indices.length; i += 3) {
            const i0 = indices[i];
            const i1 = indices[i + 1];
            const i2 = indices[i + 2];
            lineIndices.push(i0, i1, i1, i2, i2, i0);
        }
        const lineIndexArray = new Uint16Array(lineIndices)

        // Static buffer
        const uvBuffer = device.createBuffer({
            label: 'uv buffer',
            size: positionArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        })

        const tileSizeBuffer = device.createBuffer({
            label: 'tile size buffer',
            size: tileSizeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        const sectorSizeBuffer = device.createBuffer({
            label: 'sector size buffer',
            size: sectorSizeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })


        t.indexBuffer = device.createBuffer({
            label: 'index buffer',
            size: indexArray.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });

        t.lineIndexBuffer = device.createBuffer({
            label: 'line index buffer',
            size: lineIndexArray.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });

        device.queue.writeBuffer(uvBuffer, 0, positionArray)
        device.queue.writeBuffer(tileSizeBuffer, 0, tileSizeArray)
        device.queue.writeBuffer(sectorSizeBuffer, 0, sectorSizeArray)
        device.queue.writeBuffer(t.indexBuffer, 0, indexArray)
        device.queue.writeBuffer(t.lineIndexBuffer, 0, lineIndexArray)

        // Dynamic tile render buffer
        const maxTileCount = 128
        t.mvpBuffer = device.createBuffer({
            label: 'mvp buffer',
            size: maxTileCount * 16 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        t.topLeftBuffer = device.createBuffer({
            label: 'top left buffer',
            size: maxTileCount * 2 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        t.scaleBuffer = device.createBuffer({
            label: 'scale buffer',
            size: maxTileCount * 1 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        t.textureIndexBuffer = device.createBuffer({
            label: 'texture index buffer',
            size: maxTileCount * 1 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        t.neighborDataBuffer = device.createBuffer({
            label: 'neighbor data buffer',
            size: maxTileCount * 32 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        t.terrainMeshRenderGroup = device.createBindGroup({
            layout: t.terrainPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: uvBuffer } },
                { binding: 1, resource: { buffer: tileSizeBuffer } },
                { binding: 2, resource: { buffer: sectorSizeBuffer } },
                { binding: 3, resource: t.tileSource.textureAtlas.createView() },
                { binding: 4, resource: t.tileSource.textureAtlas2.createView() }
            ]
        })

        t.terrainLineRenderGroup = device.createBindGroup({
            layout: t.terrainLinePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: uvBuffer } },
                { binding: 1, resource: { buffer: tileSizeBuffer } },
                { binding: 2, resource: { buffer: sectorSizeBuffer } },
                { binding: 3, resource: t.tileSource.textureAtlas.createView() },
                { binding: 4, resource: t.tileSource.textureAtlas2.createView() }
            ]
        })

        t.indexCount = indices.length

        t.timingHelper = new TimingHelper(device)
        t.noTimingHelper = new NoTimingHelper()

        return t
    }

    render() {
        const tiles = this.tileSource.coveringTiles()
        const validTiles = tiles.filter(tile => (tile.currentTextureIndex !== -1))
        // console.log(validTiles.map(tile => { return { index: tile.currentTextureIndex, id: tile.overscaledTileID } }))
        const tileCount = validTiles.length;
        if (tileCount === 0) {
            return false
        }
        
        ////
        // Prepare dynamic bind group resource
        ////

        const mvpArray = new Float32Array(tileCount * 16);
        const topLeftArray = new Float32Array(tileCount * 2);
        const scaleArray = new Float32Array(tileCount);
        const textureIndexArray = new Uint32Array(tileCount);

        // Prepare neighbor data
        const tileInfo = validTiles.map(tile => {
            let { x, y, z } = tile.overscaledTileID.canonical
            return { key: tile.overscaledTileID.canonical.key, x, y, z }
        })
        const neighborData = computeTileNeighbors(tileInfo)

        // [neighborIndex, levelDiff, edgeIndex, samplingDirIdx] arranged alternately in the sequence N, S, W, E, NW, NE, SW, SE
        // valuesPerTile(32) = neighborCount(8) * valuesPerNeighbor(4)
        const neighborDataArray = new Int32Array(tileCount * 32);


        validTiles.forEach((rasterTile, i) => {
            const posMatrix = rasterTile.tilePosMatrix();
            const tMVP = mat4.create();
            mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix);

            mvpArray.set(tMVP, i * 16);
            topLeftArray.set(rasterTile.u_topLeft, i * 2);
            scaleArray.set([rasterTile.u_scale], i);
            textureIndexArray.set([rasterTile.currentTextureIndex], i);

            // Fill neighbor data array
            const baseIndex = i * 32;
            const tileNeighborData = neighborData.get(i)!
            const samplingIndices = computeSamplingIndices(tileNeighborData)    // determine which directional texture to sample
            tileNeighborData.forEach((n, ni) => {
                const offset = baseIndex + ni * 4;
                neighborDataArray[offset] = n.neighborIndex;
                neighborDataArray[offset + 1] = n.levelDiff;
                neighborDataArray[offset + 2] = n.edgeIndex;
                neighborDataArray[offset + 3] = samplingIndices[ni];
            });
        });

        this.device.queue.writeBuffer(this.mvpBuffer, 0, mvpArray)
        this.device.queue.writeBuffer(this.topLeftBuffer, 0, topLeftArray)
        this.device.queue.writeBuffer(this.scaleBuffer, 0, scaleArray)
        this.device.queue.writeBuffer(this.textureIndexBuffer, 0, textureIndexArray)
        this.device.queue.writeBuffer(this.neighborDataBuffer, 0, neighborDataArray)


        // Bind tile render group
        const tileRenderGroup = this.device.createBindGroup({
            layout: this.terrainPipeline.getBindGroupLayout(1),
            entries: [
                { binding: 0, resource: { buffer: this.mvpBuffer } },
                { binding: 1, resource: { buffer: this.topLeftBuffer } },
                { binding: 2, resource: { buffer: this.scaleBuffer } },
                { binding: 3, resource: { buffer: this.textureIndexBuffer } },
                { binding: 4, resource: { buffer: this.neighborDataBuffer } },
            ],
        });


        const tileLineRenderGroup = this.device.createBindGroup({
            layout: this.terrainLinePipeline.getBindGroupLayout(1),
            entries: [
                { binding: 0, resource: { buffer: this.mvpBuffer } },
                { binding: 1, resource: { buffer: this.topLeftBuffer } },
                { binding: 2, resource: { buffer: this.scaleBuffer } },
                { binding: 3, resource: { buffer: this.textureIndexBuffer } },
                { binding: 4, resource: { buffer: this.neighborDataBuffer } },
            ],
        });

        ////
        // Render pass 1 —— Terrain pass(2000us)
        ////

        const commandEncoder = this.device.createCommandEncoder()

        // Draw triangle mesh
        const terrainRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
            colorAttachments: [
                {
                    view: this.renderTexture.createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0.0 },
                    loadOp: 'clear',
                    storeOp: 'store'
                }
            ],
            depthStencilAttachment: {
                view: this.depthTexture.createView(),
                depthClearValue: 1.0,
                depthLoadOp: "clear",
                depthStoreOp: "store",
            },
        })

        terrainRenderPass.setPipeline(this.terrainPipeline)
        terrainRenderPass.setBindGroup(0, this.terrainMeshRenderGroup)
        terrainRenderPass.setBindGroup(1, tileRenderGroup)
        terrainRenderPass.setIndexBuffer(this.indexBuffer, "uint16");
        terrainRenderPass.drawIndexed(this.indexCount, tileCount)

        // Draw line
        // terrainRenderPass.setPipeline(this.terrainLinePipeline)
        // terrainRenderPass.setBindGroup(0, this.terrainLineRenderGroup)
        // terrainRenderPass.setBindGroup(1, tileLineRenderGroup)
        // terrainRenderPass.setIndexBuffer(this.lineIndexBuffer, "uint16");
        // terrainRenderPass.drawIndexed(this.indexCount / 3 * 6, tileCount)

        terrainRenderPass.end()

        commandEncoder.clearBuffer(this.mvpBuffer)
        commandEncoder.clearBuffer(this.topLeftBuffer)
        commandEncoder.clearBuffer(this.scaleBuffer)
        commandEncoder.clearBuffer(this.textureIndexBuffer)
        commandEncoder.clearBuffer(this.neighborDataBuffer)

        this.device.queue.submit([commandEncoder.finish()])
        
        return true
    }
}