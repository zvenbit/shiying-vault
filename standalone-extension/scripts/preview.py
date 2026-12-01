"""Local UI fixture only. It never makes requests to Douyin or downloads content."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = r"""
let previewJobs=[], previewItems=[];
window.chrome={runtime:{id:'direct-ui-preview',getURL:file=>'/'+file,sendMessage:async message=>{
 const op=message.operation;
 if(op==='STATUS')return{ok:true,result:{version:'1.0.0 · 界面演示',authorized:true,jobs:previewJobs,origins:[]}};
 if(op==='CREATE_JOB'){
  const job={id:'preview-task',url:message.data.source,status:'completed',title:'界面演示任务',message:'演示状态：每篇内容已整理为一个 ZIP；预览不会下载文件。',finished:1,failed:0,discovered:1,created:Date.now()/1000};
  previewItems=[{id:'preview-item',title:'一篇示例文章',author:'示例作者',status:'done',files:[{id:'preview-file',name:'示例文章.zip'}],metadata:{text:'这是界面演示正文。真实采集需要安装扩展后进行。',archive_files:['文章.md','images/001.jpg','images/002.jpg']}}];
  previewJobs=[job];return{ok:true,result:job};
 }
 if(op==='GET_JOB')return{ok:true,result:{...previewJobs[0],items:previewItems}};
 if(op==='SHOW_FILE'||op==='SHOW_JOB_FILES'||op==='OPEN_LOGIN')return{ok:false,error:'这是界面预览，安装扩展后可使用这个功能。'};
 return{ok:true,result:{}};
}},permissions:{request:async()=>true},storage:{local:{get:async()=>({}),set:async()=>{}}},tabs:{query:async()=>[{url:'https://www.douyin.com/user/example'}],create:async()=>{}}};
"""


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path in ('/', '/popup.html', '/__preview.js'):
            is_script = self.path == '/__preview.js'
            value = FIXTURE if is_script else (ROOT/'popup.html').read_text().replace(
                '<script defer src="settings.js">', '<script src="/__preview.js"></script><script defer src="settings.js">').replace(
                '<body>', '<body><p class="notice">界面预览 · 不执行真实采集或下载</p>')
            data = value.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript; charset=utf-8' if is_script else 'text/html; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()


if __name__ == '__main__':
    print('UI fixture: http://127.0.0.1:8877/popup.html', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8877), Handler).serve_forever()
