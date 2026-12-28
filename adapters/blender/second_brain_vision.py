"""Second Brain OS: explicit, read-only Blender camera and scene snapshots."""
bl_info = {
    "name": "Second Brain Vision Bridge",
    "author": "Second Brain OS",
    "version": (1, 1, 0),
    "blender": (4, 2, 0),
    "location": "3D View > Sidebar > Second Brain",
    "category": "3D View",
}

import base64
import hashlib
import itertools
import json
import pathlib
import struct
import tempfile
import time
import urllib.error
import urllib.request
import uuid

import bpy
from bpy.app.handlers import persistent
from bpy.props import IntProperty, StringProperty

MANIFEST = {"adapterId": "blender", "adapterVersion": "1.1.0",
            "protocolVersion": 1, "modes": ["editor"],
            "sourceKinds": ["camera"], "operations": ["capture", "inspect"]}
SESSION = None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# No proxies, redirects, external hosts, arbitrary commands or credentials on disk.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def post(port, path, body, token=None):
    if path not in ("pair", "poll", "result", "disconnect", "inspect-poll", "inspect-result"):
        raise ValueError("Unsupported bridge route")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    encoded = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if path == "inspect-result" and len(encoded) > 1024 * 1024:
        raise ValueError("Inspection exceeds payload limit")
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/vision-bridge/{path}",
        data=encoded, headers=headers, method="POST")
    with OPENER.open(request, timeout=3) as response:
        payload = response.read(16385)
        if len(payload) > 16384:
            raise ValueError("Invalid bridge response")
        return json.loads(payload)


def context_key(context):
    scene = context.scene
    return (bpy.data.filepath, scene.as_pointer(), scene.camera.as_pointer() if scene.camera else 0)


def disconnect():
    global SESSION
    old, SESSION = SESSION, None
    if old:
        try:
            post(old["port"], "disconnect", {"identity": old["identity"]}, old["token"])
        except Exception:
            pass  # Server expiry and explicit UI Stop are the fallback.


@persistent
def on_load_pre(_unused):
    disconnect()


def camera_png(context, width, height):
    """One temporary OpenGL scene-camera render; restore settings even on failure."""
    scene = context.scene
    if not scene.camera:
        raise ValueError("No active scene camera")
    render = scene.render
    settings = render.image_settings
    # Preserve aspect ratio, including non-square pixel aspect. Never crop or exceed bounds.
    aspect = (render.resolution_x * render.pixel_aspect_x /
              (render.resolution_y * render.pixel_aspect_y))
    w = max(1, min(width, int(height * aspect)))
    h = max(1, min(height, int(width / aspect)))
    # Blender's minimum resolution is 4 pixels.
    if w < 4 or h < 4:
        raise ValueError("Unsupported aspect ratio")
    old_render = {k: getattr(render, k) for k in (
        "filepath", "resolution_x", "resolution_y", "resolution_percentage",
        "pixel_aspect_x", "pixel_aspect_y", "use_file_extension", "use_border")}
    old_format = settings.file_format
    old_color = settings.color_mode
    old_depth = settings.color_depth
    with tempfile.TemporaryDirectory(prefix="second-brain-vision-") as tmp:
        target = pathlib.Path(tmp) / "camera.png"
        try:
            render.filepath = str(target)
            render.resolution_x, render.resolution_y = w, h
            render.resolution_percentage = 100
            render.pixel_aspect_x = render.pixel_aspect_y = 1
            render.use_file_extension = True
            render.use_border = False
            settings.file_format = "PNG"
            settings.color_mode = "RGB"
            settings.color_depth = "8"
            result = bpy.ops.render.opengl(write_still=True, view_context=False)
            if "FINISHED" not in result or not target.is_file() or target.stat().st_size > 5 * 1024 * 1024:
                raise ValueError("Camera render unavailable or too large")
            data = target.read_bytes()
            if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n":
                raise ValueError("Invalid render")
            actual_w, actual_h = struct.unpack(">II", data[16:24])
            if not (0 < actual_w <= width and 0 < actual_h <= height):
                raise ValueError("Unexpected render dimensions")
            return data, actual_w, actual_h
        finally:
            # Restore format first because format changes can reset color/depth.
            settings.file_format = old_format
            settings.color_mode = old_color
            settings.color_depth = old_depth
            for key, value in old_render.items():
                setattr(render, key, value)


class SBVISION_OT_pair(bpy.types.Operator):
    bl_idname = "sbvision.pair"
    bl_label = "Pair with Second Brain"

    def execute(self, context):
        global SESSION
        wm = context.window_manager
        code = wm.sbvision_code.strip()
        wm.sbvision_code = ""
        if SESSION:
            self.report({"WARNING"}, "Disconnect first")
            return {"CANCELLED"}
        if not context.scene.camera or len(code) != 32:
            self.report({"WARNING"}, "Set an active scene camera and enter a pairing code")
            return {"CANCELLED"}
        identity = {"adapterId": "blender", "mode": "editor",
                    "instanceId": uuid.uuid4().hex, "projectId": uuid.uuid4().hex,
                    "revision": uuid.uuid4().hex}
        try:
            result = post(wm.sbvision_port, "pair", {"code": code, "manifest": MANIFEST, "identity": identity})
            token = result["token"]
            if not isinstance(token, str) or len(token) != 64:
                raise ValueError("Invalid token")
            SESSION = {"port": wm.sbvision_port, "identity": identity,
                       "context": context_key(context), "token": token}
            self.report({"INFO"}, "Camera paired")
            return {"FINISHED"}
        except Exception:
            self.report({"ERROR"}, "Pairing failed. Check Second Brain and generate a fresh code.")
            return {"CANCELLED"}


class SBVISION_OT_capture(bpy.types.Operator):
    bl_idname = "sbvision.capture"
    bl_label = "Capture requested frame"

    def execute(self, context):
        if not SESSION:
            return {"CANCELLED"}
        if context_key(context) != SESSION["context"]:
            disconnect()
            self.report({"WARNING"}, "Scene or camera changed. Pair again.")
            return {"CANCELLED"}
        session = SESSION
        try:
            command = post(session["port"], "poll", {"identity": session["identity"]}, session["token"])["command"]
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Connection expired or unavailable. Pair again.")
            return {"CANCELLED"}
        if command is None:
            self.report({"INFO"}, "Request a frame in Second Brain first.")
            return {"FINISHED"}
        try:
            if (command["kind"] != "capture" or command["protocolVersion"] != 1 or
                command["identity"] != session["identity"] or command["sourceId"] != "scene-camera" or
                type(command["width"]) is not int or type(command["height"]) is not int or
                not 1 <= command["width"] <= 1280 or not 1 <= command["height"] <= 1280 or
                command["width"] * command["height"] > 1280 * 720 or
                time.time_ns() // 1_000_000 >= command["deadlineMs"]):
                raise ValueError("Unsupported or expired command")
            result = {k: command[k] for k in ("protocolVersion", "commandId", "sessionId", "identity", "sourceId")}
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Invalid capture command; disconnected.")
            return {"CANCELLED"}
        try:
            data, w, h = camera_png(context, command["width"], command["height"])
            result.update(status="captured", capturedAtMs=time.time_ns() // 1_000_000,
                          mime="image/png", width=w, height=h,
                          data=base64.b64encode(data).decode("ascii"), sha256=hashlib.sha256(data).hexdigest())
        except Exception:
            result.update(status="failed", code="capture-failed")
        try:
            post(session["port"], "result", {"identity": session["identity"], "result": result}, session["token"])
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Capture rejected or expired. Pair again.")
            return {"CANCELLED"}
        if result["status"] == "failed":
            self.report({"ERROR"}, "Camera render failed. Check scene camera and render settings.")
            return {"CANCELLED"}
        self.report({"INFO"}, "Frame sent to Second Brain")
        return {"FINISHED"}


# Explicit allowlist. Do not read .blend paths, custom properties, scripts,
# image/texture paths, evaluated geometry, arbitrary attributes or unrelated scenes.
def display_label(value):
    if value is None:
        return None
    return "".join(c for c in str(value) if ord(c) >= 32 and ord(c) != 127)[:80] or "(unnamed)"


def values(vector):
    return [float(v) for v in vector]


def scene_observation(context):
    if context.mode != "OBJECT":
        raise ValueError("Object Mode required")
    scene = context.scene
    view_layer = context.view_layer
    rows = []
    for obj in itertools.islice(scene.objects, 64):
        mode = obj.rotation_mode
        rotation = (obj.rotation_quaternion if mode == "QUATERNION" else
                    obj.rotation_axis_angle if mode == "AXIS_ANGLE" else obj.rotation_euler)
        selected = (view_layer.objects.get(obj.name) == obj and obj.select_get(view_layer=view_layer))
        row = {"name": display_label(obj.name), "type": obj.type,
               "parent": display_label(obj.parent.name) if obj.parent else None,
               "selected": bool(selected),
               "location": values(obj.location), "rotationMode": mode,
               "rotation": values(rotation), "scale": values(obj.scale),
               "worldLocation": values(obj.matrix_world.translation),
               "collectionCount": len(obj.users_collection),
               "collections": [display_label(col.name) for col in itertools.islice(obj.users_collection, 16)],
               "materialCount": len(obj.material_slots),
               "materials": [display_label(slot.material.name) if slot.material else None
                             for slot in itertools.islice(obj.material_slots, 16)],
               "modifierCount": len(obj.modifiers),
               "modifiers": [{"name": display_label(mod.name), "type": mod.type}
                             for mod in itertools.islice(obj.modifiers, 16)],
               "mesh": None, "armature": None, "camera": None, "light": None}
        data = obj.data
        if obj.type == "MESH":
            # Original data only: no modifiers evaluated, no edit-mode conversion.
            if data.is_editmode:
                raise ValueError("Mesh is in Edit Mode")
            row["mesh"] = {"vertices": len(data.vertices), "edges": len(data.edges),
                           "polygons": len(data.polygons)}
        elif obj.type == "ARMATURE":
            row["armature"] = {"boneCount": len(data.bones),
                              "bones": [{"name": display_label(b.name),
                                         "parent": display_label(b.parent.name) if b.parent else None}
                                        for b in itertools.islice(data.bones, 32)]}
        elif obj.type == "CAMERA":
            row["camera"] = {"type": data.type, "lens": float(data.lens),
                             "orthoScale": float(data.ortho_scale),
                             "clipStart": float(data.clip_start), "clipEnd": float(data.clip_end)}
        elif obj.type == "LIGHT":
            row["light"] = {"type": data.type, "energy": float(data.energy), "color": values(data.color)}
        rows.append(row)
    return {"sceneName": display_label(scene.name), "viewLayer": display_label(view_layer.name),
            "activeCamera": display_label(scene.camera.name) if scene.camera else None,
            "frame": scene.frame_current, "totalObjects": len(scene.objects), "objects": rows}


class SBVISION_OT_inspect(bpy.types.Operator):
    bl_idname = "sbvision.inspect"
    bl_label = "Inspect requested scene"

    def execute(self, context):
        if not SESSION:
            return {"CANCELLED"}
        if context_key(context) != SESSION["context"]:
            disconnect()
            self.report({"WARNING"}, "Scene or camera changed. Pair again.")
            return {"CANCELLED"}
        session = SESSION
        try:
            command = post(session["port"], "inspect-poll", {"identity": session["identity"]},
                           session["token"])["command"]
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Inspection connection expired or unavailable.")
            return {"CANCELLED"}
        if command is None:
            self.report({"INFO"}, "Request scene inspection in Second Brain first.")
            return {"FINISHED"}
        try:
            if (set(command) != {"protocolVersion", "kind", "commandId", "sessionId", "identity", "deadlineMs"} or
                command["kind"] != "inspect" or command["protocolVersion"] != 1 or
                command["identity"] != session["identity"] or
                time.time_ns() // 1_000_000 >= command["deadlineMs"]):
                raise ValueError("Invalid inspection command")
            result = {k: command[k] for k in ("protocolVersion", "commandId", "sessionId", "identity")}
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Invalid inspection request; disconnected.")
            return {"CANCELLED"}
        try:
            observation = scene_observation(context)
            result.update(status="inspected", inspectedAtMs=time.time_ns() // 1_000_000, observation=observation)
            # Fail explicitly rather than sending a partial or invalid observation.
            if len(json.dumps({"identity": session["identity"], "result": result}, ensure_ascii=False, allow_nan=False).encode("utf-8")) > 1024 * 1024:
                raise ValueError("Inspection too large")
        except Exception:
            result = {k: command[k] for k in ("protocolVersion", "commandId", "sessionId", "identity")}
            result.update(status="failed", code="inspection-failed")
        try:
            post(session["port"], "inspect-result", {"identity": session["identity"], "result": result},
                 session["token"])
        except Exception:
            disconnect()
            self.report({"ERROR"}, "Inspection rejected or expired. Pair again.")
            return {"CANCELLED"}
        if result["status"] == "failed":
            self.report({"ERROR"}, "Scene inspection unavailable. Use Object Mode and try again.")
            return {"CANCELLED"}
        self.report({"INFO"}, "Read-only scene inspection sent to Second Brain")
        return {"FINISHED"}


class SBVISION_OT_disconnect(bpy.types.Operator):
    bl_idname = "sbvision.disconnect"
    bl_label = "Disconnect"

    def execute(self, context):
        disconnect()
        return {"FINISHED"}


class SBVISION_PT_panel(bpy.types.Panel):
    bl_label = "Second Brain Vision"
    bl_idname = "SBVISION_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Second Brain"

    def draw(self, context):
        layout = self.layout
        if SESSION:
            layout.label(text="Camera paired (read-only)")
            layout.operator("sbvision.capture", icon="CAMERA_DATA")
            layout.operator("sbvision.inspect", icon="OUTLINER")
            layout.operator("sbvision.disconnect")
        else:
            layout.prop(context.window_manager, "sbvision_port")
            layout.prop(context.window_manager, "sbvision_code")
            layout.operator("sbvision.pair")
        layout.label(text="No object changes or automatic inspection")


CLASSES = (SBVISION_OT_pair, SBVISION_OT_capture, SBVISION_OT_inspect, SBVISION_OT_disconnect, SBVISION_PT_panel)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.WindowManager.sbvision_port = IntProperty(name="Local port", default=3000, min=1, max=65535, options={"SKIP_SAVE"})
    bpy.types.WindowManager.sbvision_code = StringProperty(name="Pairing code", subtype="PASSWORD", maxlen=32, options={"SKIP_SAVE"})
    bpy.app.handlers.load_pre.append(on_load_pre)


def unregister():
    disconnect()
    if on_load_pre in bpy.app.handlers.load_pre:
        bpy.app.handlers.load_pre.remove(on_load_pre)
    del bpy.types.WindowManager.sbvision_code
    del bpy.types.WindowManager.sbvision_port
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)


if __name__ == "__main__":
    register()
