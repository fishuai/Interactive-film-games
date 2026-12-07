extends Node2D

@export_range(8, 48) var frame_count := 18
@export_range(8, 48) var fps := 24
@export_range(48, 192) var frame_size := 112
@export_range(1, 4) var ring_count := 3
@export_range(0.5, 6.0) var line_width := 1.5
@export var colors := PackedColorArray([Color("#ed9e16"), Color("#f0d37a"), Color("#7de8d3")])

var textures: Array[ImageTexture] = []
var elapsed := 0.0
var status: Label


func _ready() -> void:
	var frames: Array[Image] = []
	var export_path := ""
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--out="):
			export_path = argument.trim_prefix("--out=")
	if colors.is_empty():
		colors.append(Color.WHITE)
	for index in range(frame_count):
		frames.append(make_frame(float(index) / float(frame_count - 1)))
	if not export_path.is_empty():
		get_tree().quit(export_pack(frames, export_path))
		return

	for frame in frames:
		textures.append(ImageTexture.create_from_image(frame))
	var button := Button.new()
	button.text = "Export .fmvfx"
	button.position = Vector2(24, 337)
	add_child(button)
	status = Label.new()
	status.position = Vector2(24, 370)
	add_child(status)
	button.pressed.connect(func() -> void: choose_export(frames))


func choose_export(frames: Array[Image]) -> void:
	var dialog := FileDialog.new()
	dialog.title = "Export FMV feedback"
	dialog.access = FileDialog.ACCESS_FILESYSTEM
	dialog.file_mode = FileDialog.FILE_MODE_SAVE_FILE
	dialog.current_file = "rings.fmvfx"
	dialog.add_filter("*.fmvfx", "FMV feedback")
	add_child(dialog)
	dialog.file_selected.connect(func(path: String) -> void:
		var output := path if path.ends_with(".fmvfx") else path + ".fmvfx"
		var result := export_pack(frames, output)
		status.text = "Exported " + output.get_file() if result == OK else "Export failed"
	)
	dialog.close_requested.connect(dialog.queue_free)
	dialog.popup_centered(Vector2i(650, 420))


func _process(delta: float) -> void:
	elapsed += delta
	queue_redraw()


func _draw() -> void:
	if textures.is_empty():
		return
	var index := int(elapsed * fps) % (frame_count + fps)
	if index < frame_count:
		draw_texture_rect(textures[index], Rect2(64, 12, 312, 312), false)


func make_frame(progress: float) -> Image:
	var image := Image.create(frame_size, frame_size, false, Image.FORMAT_RGBA8)
	var center := Vector2.ONE * (frame_size - 1) * 0.5
	for y in range(frame_size):
		for x in range(frame_size):
			var radius := Vector2(x, y).distance_to(center)
			var pixel := Color.TRANSPARENT
			for ring in range(ring_count):
				var phase := (progress - ring * 0.09) / (1.0 - ring * 0.09)
				if phase < 0.0 or phase >= 1.0:
					continue
				var target := lerpf(frame_size * 0.08, frame_size * 0.47, 1.0 - pow(1.0 - phase, 2.0))
				var gap := absf(radius - target)
				var color := colors[ring % colors.size()]
				var edge := 1.0 - smoothstep(line_width * 0.5, line_width * 0.5 + 1.0, gap)
				var glow := 0.25 * (1.0 - smoothstep(0.0, line_width + 4.0, gap))
				color.a *= maxf(edge, glow) * (1.0 - phase) * smoothstep(0.0, 0.12, phase)
				if color.a > 0.0:
					pixel = pixel.blend(color)
			image.set_pixel(x, y, pixel)
	return image


func export_pack(frames: Array[Image], path: String) -> Error:
	var columns := mini(8, frames.size())
	var rows := ceili(float(frames.size()) / columns)
	var atlas := Image.create(columns * frame_size, rows * frame_size, false, Image.FORMAT_RGBA8)
	for index in range(frames.size()):
		var position := Vector2i(index % columns, floori(float(index) / columns)) * frame_size
		atlas.blit_rect(frames[index], Rect2i(Vector2i.ZERO, frames[index].get_size()), position)
	var png := Marshalls.raw_to_base64(atlas.save_png_to_buffer())
	if png.length() > 2_750_000:
		push_error("Atlas exceeds the FMV import limit")
		return ERR_FILE_CANT_WRITE
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		return FileAccess.get_open_error()
	file.store_string(JSON.stringify({
		"format": "fmv.godot-atlas.v1", "image": "data:image/png;base64," + png,
		"columns": columns, "rows": rows, "frames": frames.size(), "fps": fps
	}))
	file.flush()
	return file.get_error()
