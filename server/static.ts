import {extname} from 'node:path'

const mime:Record<string,string>={
 '.mp4':'video/mp4','.css':'text/css','.js':'text/javascript','.html':'text/html',
 '.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'
}
// Shared by the server and release checks. Only named public files and bundled
// Vite assets can be served, even if a working tree contains other data.
export function staticAsset(path:string){
 if(!/^\/(?:assets\/[\w-]+\.[\w]+|index\.html|(?:bench|registration|language)\.json|mic\.js|(?:favicon|station)\.svg|bench\.(?:html|js))?$/.test(path))return null
 const file=path==='/'?'/index.html':path
 const type=mime[extname(file)]
 return type?{file,type}:null
}
