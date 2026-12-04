// svgcanvas ships no types: a 2D canvas context that records to SVG.
declare module 'svgcanvas' {
  export class Context {
    constructor(options: { width: number; height: number })
    getSerializedSvg(fixNamedEntities?: boolean): string
  }
}
