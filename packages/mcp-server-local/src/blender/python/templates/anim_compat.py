"""
anim_compat.py - Blender 4.x + 5.x Slotted Actions F-Curve compatibility helpers.
"""


def set_action_linear_interpolation(obj):
    """Set LINEAR keyframe interpolation across Blender 4.x legacy actions and 5.x slotted actions."""
    if not getattr(obj, "animation_data", None) or not obj.animation_data.action:
        return
    action = obj.animation_data.action
    fcurves = list(getattr(action, "fcurves", ()))
    if not fcurves:
        slot = getattr(obj.animation_data, "action_slot", None)
        if slot is not None:
            try:
                from bpy_extras import anim_utils
                bag = anim_utils.action_get_channelbag_for_slot(action, slot)
                if bag is not None:
                    fcurves = list(bag.fcurves)
            except Exception:
                fcurves = []
        if not fcurves:
            for layer in getattr(action, "layers", ()):
                for strip in getattr(layer, "strips", ()):
                    for bag in getattr(strip, "channelbags", ()):
                        fcurves.extend(getattr(bag, "fcurves", ()))
    for fcurve in fcurves:
        for kf in fcurve.keyframe_points:
            kf.interpolation = 'LINEAR'
