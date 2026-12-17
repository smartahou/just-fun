"""Local opt-in synthetic tensor benchmark; no downloads, no media files."""
import argparse
import json
import time
from pathlib import Path

def shape_arg(value):
    try:
        shape=tuple(int(x) for x in value.split(","))
    except ValueError as e:
        raise argparse.ArgumentTypeError("expected N,C,H,W") from e
    if len(shape)!=4 or shape[0]!=1 or shape[1]!=3 or min(shape[2:])<16 or max(shape[2:])>512:
        raise argparse.ArgumentTypeError("expected 1,3,H,W; H/W 16..512")
    return shape

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("model",type=Path)
    p.add_argument("--shape",type=shape_arg,default=(1,3,128,128))
    p.add_argument("--runs",type=int,default=5,choices=range(1,51),metavar="1..50")
    args=p.parse_args()
    if not args.model.is_file() or args.model.suffix.lower()!=".onnx":
        p.error("provide a trusted local ONNX model")
    import numpy as np
    import openvino as ov
    core=ov.Core()
    available=list(core.available_devices)
    sample=np.random.default_rng(7198).random(args.shape,dtype=np.float32)
    report={"shape":args.shape,"devices":available,"openvino":ov.__version__,"runs":args.runs,"results":[]}
    reference=None
    for device in ("CPU","GPU","NPU"):
        row={"device":device}
        if not any(d==device or d.startswith(device+".") for d in available):
            row.update(status="unavailable");report["results"].append(row);continue
        try:
            model=core.read_model(args.model)
            if len(model.inputs)!=1 or len(model.outputs)!=1:
                raise ValueError("requires one input and one output")
            model.reshape({model.input(0):list(args.shape)})
            dtype=model.input(0).element_type
            if dtype not in (ov.Type.f32,ov.Type.f16):
                raise ValueError("requires FP32/FP16 input")
            data=sample.astype(np.float16 if dtype==ov.Type.f16 else np.float32)
            t=time.perf_counter()
            compiled=core.compile_model(model,device)
            row["compile_seconds"]=time.perf_counter()-t
            row["execution_devices"]=list(compiled.get_property("EXECUTION_DEVICES"))
            if not row["execution_devices"] or any(d!=device and not d.startswith(device+".") for d in row["execution_devices"]):
                raise RuntimeError("unexpected execution device")
            req=compiled.create_infer_request()
            for _ in range(2):req.infer({0:data})
            times=[]
            for _ in range(args.runs):
                t=time.perf_counter()
                req.infer({0:data})
                times.append(time.perf_counter()-t)
            out=req.get_output_tensor(0).data.astype(np.float32,copy=True)
            if out.ndim!=4 or out.shape[0:2]!=(1,3) or not np.isfinite(out).all() or any(x<y for x,y in zip(out.shape[2:],args.shape[2:])):
                raise ValueError("unexpected SR output geometry or nonfinite values")
            row.update(status="ok",output_shape=list(out.shape),mean_seconds=sum(times)/len(times),images_per_second=len(times)/sum(times))
            if device=="CPU":reference=out
            elif reference is not None and reference.shape==out.shape:
                delta=out-reference
                row.update(cpu_reference_mae=float(np.abs(delta).mean()),cpu_reference_max_abs=float(np.abs(delta).max()))
        except Exception as e:
            row.update(status="failed",error=str(e)[:2000])
        report["results"].append(row)
    print(json.dumps(report,indent=2,ensure_ascii=False))
    return 0 if any(r["status"]=="ok" for r in report["results"]) else 1

if __name__=="__main__":
    raise SystemExit(main())
