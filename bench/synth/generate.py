"""Offline Blender fixture generator. Run with Blender, never import in the worker.

blender --background --python bench/synth/generate.py -- --out /runs/synth --kind shoe
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def material(name, color, textured=False):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    nodes = result.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = 0.8
    if textured:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 75 if name == "Table" else 18
        noise.inputs["Detail"].default_value = 2
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (*(c * 0.35 for c in color), 1)
        ramp.color_ramp.elements[1].color = (*color, 1)
        result.node_tree.links.new(noise.outputs["Fac"], ramp.inputs[0])
        result.node_tree.links.new(ramp.outputs[0], shader.inputs["Base Color"])
    return result


def shape(kind, location, scale, surface, *, product=True):
    if kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=48, ring_count=24, location=location
        )
    elif kind == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=64, radius=1, depth=2, location=location
        )
    else:
        bpy.ops.mesh.primitive_cube_add(size=2, location=location)
    obj = bpy.context.object
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(surface)
    obj.pass_index = 1 if product else 0
    if kind != "sphere":
        bevel = obj.modifiers.new("Soft edges", "BEVEL")
        bevel.width = min(scale) * 0.25
        bevel.segments = 3
    for polygon in obj.data.polygons:
        polygon.use_smooth = kind != "cube"
    return obj


def lettering(text, location, size, surface):
    bpy.ops.object.text_add(location=location, rotation=(math.pi / 2, 0, 0))
    obj = bpy.context.object
    obj.data.body = text
    obj.data.size = size
    obj.data.extrude = 0.002
    obj.data.materials.append(surface)
    obj.pass_index = 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--kind", choices=["shoe", "bottle"], required=True)
    parser.add_argument("--frames", type=int, default=200)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--mat", type=Path)
    parser.add_argument("--glossy", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    root = args.out / args.kind
    (root / "rgb").mkdir(parents=True, exist_ok=True)
    (root / "ground_truth").mkdir(exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    table = material("Table", (0.65, 0.62, 0.56), True)
    upper = material(
        "Upper" if args.kind == "shoe" else "Body", (0.12, 0.55, 0.75), True
    )
    white = material("Sole", (0.85, 0.88, 0.82))
    dark = material("Protected logo", (0.03, 0.04, 0.06))
    accent = material("Accent", (0.85, 0.35, 0.12), True)
    if args.glossy:
        for surface in [upper, white, dark, accent]:
            shader = surface.node_tree.nodes.get("Principled BSDF")
            shader.inputs["Roughness"].default_value = 0.05
            shader.inputs["Metallic"].default_value = 0.8
    shape("cube", (0, 0, -0.08), (5, 5, 0.08), table, product=False)
    if args.mat:
        surface = bpy.data.materials.new("Capture mat")
        surface.use_nodes = True
        image = surface.node_tree.nodes.new("ShaderNodeTexImage")
        image.image = bpy.data.images.load(str(args.mat))
        shader = surface.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Roughness"].default_value = 1
        surface.node_tree.links.new(image.outputs["Color"], shader.inputs["Base Color"])
        bpy.ops.mesh.primitive_plane_add(size=2, location=(0, 0, 0.002))
        board = bpy.context.object
        board.scale = (1.05, 1.485, 1)
        board.data.materials.append(surface)
        board.pass_index = 0
    if args.kind == "shoe":
        shape("cube", (0, 0, 0.14), (0.95, 0.36, 0.12), white)
        shape("sphere", (0, 0, 0.42), (0.88, 0.33, 0.30), upper)
        shape("cube", (-0.52, 0, 0.52), (0.24, 0.30, 0.24), accent)
        for i in range(6):
            lace = shape(
                "cylinder", (-0.35 + i * 0.14, 0, 0.72), (0.018, 0.018, 0.24), white
            )
            lace.rotation_euler[0] = math.pi / 2
        lettering("DYE", (-0.3, -0.326, 0.35), 0.22, dark)
        target = Vector((0, 0, 0.4))
    else:
        shape("cylinder", (0, 0, 0.7), (0.34, 0.34, 0.68), upper)
        shape("cylinder", (0, 0, 1.4), (0.22, 0.22, 0.1), accent)
        shape("cylinder", (0, 0, 1.54), (0.24, 0.24, 0.08), dark)
        shape("cube", (0, -0.335, 0.8), (0.26, 0.012, 0.22), white)
        lettering("DYE", (-0.21, -0.351, 0.75), 0.19, dark)
        target = Vector((0, 0, 0.8))
    bpy.ops.object.light_add(type="AREA", location=(1, -3, 5))
    bpy.context.object.data.energy = 350
    bpy.context.object.data.shape = "DISK"
    bpy.context.object.data.size = 5
    bpy.ops.object.camera_add()
    camera = bpy.context.object
    camera.data.lens = 40
    scene = bpy.context.scene
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 12
    scene.render.resolution_x = args.width
    scene.render.resolution_y = args.height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.world.color = (0.55, 0.55, 0.55)
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.use_nodes = True
    scene.view_layers[0].use_pass_object_index = True
    tree = scene.node_tree
    tree.nodes.clear()
    layers = tree.nodes.new("CompositorNodeRLayers")
    composite = tree.nodes.new("CompositorNodeComposite")
    tree.links.new(layers.outputs["Image"], composite.inputs[0])
    threshold = tree.nodes.new("CompositorNodeMath")
    threshold.operation = "GREATER_THAN"
    tree.links.new(layers.outputs["IndexOB"], threshold.inputs[0])
    threshold.inputs[1].default_value = 0
    masks = tree.nodes.new("CompositorNodeOutputFile")
    masks.base_path = str(root / "ground_truth")
    masks.file_slots[0].path = "mask_"
    masks.format.file_format = "PNG"
    masks.format.color_mode = "BW"
    tree.links.new(threshold.outputs[0], masks.inputs[0])
    cameras = []
    for index in range(args.frames):
        scene.frame_set(index + 1)
        theta = 4 * math.pi * index / args.frames
        elevation = math.radians(18 + 22 * index / max(args.frames - 1, 1))
        radius = 4.5 + 0.04 * math.sin(index * 1.7)
        camera.location = target + Vector(
            (
                radius * math.cos(theta),
                radius * math.sin(theta),
                radius * math.tan(elevation),
            )
        )
        camera.rotation_euler = (
            (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        )
        scene.view_settings.exposure = 0.04 * math.sin(index * 0.31)
        scene.cycles.seed = 41 + index
        scene.render.filepath = str(root / "rgb" / f"{index + 1:06d}.png")
        bpy.ops.render.render(write_still=True)
        cameras.append(
            {
                "frame": index + 1,
                "camera_to_world": [list(row) for row in camera.matrix_world],
            }
        )
    (root / "manifest.json").write_text(
        json.dumps(
            {
                "kind": args.kind,
                "frames": args.frames,
                "width": args.width,
                "height": args.height,
                "seed": 41,
                "scene_unit_m": 0.1 if args.mat else 0.15,
                "mat_layout": "dyedrop-a4-v1" if args.mat else None,
                "glossy": args.glossy,
                "video_input_fps": 10,
                "video_output_fps": 30,
                "cameras": cameras,
                "notes": "Procedural synthetic fixture; ground-truth masks/poses are evaluation data only.",
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
