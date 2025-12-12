import mapboxgl, { LngLat } from 'mapbox-gl'
import TileManager from './core/tile_manager'
import { TileDrivenLayer } from './test/tileDrivenLayer'
import Stats from 'three/addons/libs/stats.module.js'

// DOM Configuration //////////////////////////////////////////////////////////////////////////////////////////////////////

// Map
const mapDiv = document.createElement('div')
mapDiv.style.height = '100%'
mapDiv.style.width = '100%'
mapDiv.style.zIndex = '1'
mapDiv.id = 'map'
document.body.appendChild(mapDiv)

// Debug
const container = document.createElement('div')
container.style.position = 'fixed'
container.style.top = '20px'
container.style.left = '100px'
document.body.appendChild(container)

mapboxgl.accessToken = 'pk.eyJ1IjoieWNzb2t1IiwiYSI6ImNrenozdWdodDAza3EzY3BtdHh4cm5pangifQ.ZigfygDi2bK4HXY1pWh-wg'

const map = new mapboxgl.Map({
    style: 'mapbox://styles/mapbox/dark-v10', // 用satellite会导致龟速渲染！！！！！
    center: [-78, 33.9],
    projection: 'mercator',
    container: 'map',
    antialias: true,
    zoom: 14,
})

map.on('load', () => {
    const tileManager = new TileManager(map) // 'tile_manager'
    map.addLayer(tileManager)

    addContrastDom(tileManager)
})

const stats = new Stats()
stats.showPanel(0)
stats.dom.style.position = 'absolute'
stats.dom.style.left = '90vw'
stats.dom.style.top = '0px'
document.body.appendChild(stats.domElement)

map.on('render', () => {
    stats.update();
});

// map.on('moveend', () => {
//     const {
//         _center: { lng, lat },
//         zoom,
//         pitch,
//         bearing,
//     } = map.transform

//     window.location.hash = `#/${lng}/${lat}/${zoom}/${pitch}/${bearing}`
// })

// if (window.location.hash) {
//     const [_, lng, lat, zoom, pitch, bearing] = window.location.hash.split('/')
//     map.jumpTo({
//         center: [+lng, +lat],
//         zoom: +zoom,
//         pitch: +pitch,
//         bearing: +bearing,
//     })
// }

function addContrastDom(tileManager: TileManager) {
    const domfrag = document.createDocumentFragment()

    const button1 = document.createElement('button')
    button1.innerText = 'mapbox-raster-layer'
    button1.onclick = () => {
        map.addLayer({
            id: 'mapbox-raster-layer',
            type: 'raster',
            source: {
                id: 'mapbox-raster-source',
                type: 'raster',
                tiles: ['/TTB/v0/terrain-rgb/{z}/{x}/{y}.png'],
            },
        })
    }
    domfrag.appendChild(button1)

    const button2 = document.createElement('button')
    button2.innerText = 'underaxe-raster-layer'
    button2.onclick = () => {
        const tileDrivenLayer = new TileDrivenLayer('dLayer', tileManager)
        map.addLayer(tileDrivenLayer)
    }
    domfrag.appendChild(button2)

    const button3 = document.createElement('button')
    button3.innerText = 'remove-all'
    button3.onclick = () => {
        if (map.getLayer('dLayer')) {
            map.removeLayer('dLayer')
        }

        if (map.getLayer('mapbox-raster-layer')) {
            const layer = map.getLayer('mapbox-raster-layer')!
            const source = layer.source
            map.removeLayer('mapbox-raster-layer')
            source && map.removeSource(source)
        }
    }
    domfrag.appendChild(button3)


    const button4 = document.createElement('button')
    button4.innerText = 'stress-test'
    button4.onclick = () => {
        // 简单的开始/停止切换
        const RUN_FLAG_KEY = '__stress_running__'
        const RAF_ID_KEY = '__stress_raf_id__'
        const TARGET_KEY = '__stress_target__'
        const START_TIME_KEY = '__stress_start_time__'

        const anyMap = map as any
        const running: boolean = !!anyMap[RUN_FLAG_KEY]

        if (running) {
            // 停止
            const rafId: number | undefined = anyMap[RAF_ID_KEY]
            if (rafId !== undefined) cancelAnimationFrame(rafId)
            anyMap[RUN_FLAG_KEY] = false
            anyMap[RAF_ID_KEY] = undefined
            anyMap[TARGET_KEY] = undefined
            anyMap[START_TIME_KEY] = undefined
            // 可选择复位视图（保持当前视图更直观）
            // map.setPitch(0)
            // map.setBearing(0)
            button4.innerText = 'stress-test'
            return
        }

        // 启动
        const target = new LngLat(-78, 33.9) // 以当前中心为旋转中心
        const pitch = 60
        const degPerSec = 30

        map.setCenter(target)
        map.setPitch(pitch)
        map.setZoom(14)

        anyMap[RUN_FLAG_KEY] = true
        anyMap[TARGET_KEY] = target
        anyMap[START_TIME_KEY] = performance.now()

        const step = (now: number) => {
            if (!anyMap[RUN_FLAG_KEY]) return
            const startTime: number = anyMap[START_TIME_KEY]
            const elapsedSec = (now - startTime) / 1000
            const bearing = (elapsedSec * degPerSec) % 360
            // 固定中心，更新俯仰与方位角
            map.setPitch(pitch)
            map.setBearing(bearing)
            anyMap[RAF_ID_KEY] = requestAnimationFrame(step)
            map.triggerRepaint()
        }

        anyMap[RAF_ID_KEY] = requestAnimationFrame(step)
        button4.innerText = 'stop-stress'
    }
    domfrag.appendChild(button4)

    container.appendChild(domfrag)
}
