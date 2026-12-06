# Atomic HUD annotation protection

This overlay extends the reviewed cluster-render 0.8.24 source. It changes no
map configuration, driver profile, HUD claim or BMW warning precedence.

`avoid_video=1` is an opt-in layer flag. The compositor removes a protected
layer from the drawn set if it could touch a video. It reserves both the
pending rectangle and the last successfully flushed rectangle, including a
video retained during fade-out although its client set visible=false. Rotated,
scaled, animated or composited video geometry fails closed. A blocked hide
cannot be deferred behind the map move by the upload-budget uncover mechanism.

The hello advertises `avoid_video=1` and `video_geometry=1`. The latter exports
versioned flat JSON lines with both rectangles. Applications may use them to
find free space, but only the compositor guard protects the interval between
status polls. The Maps runtime requires both capabilities before sending text.

Apply with `python3 apply.py <native/cluster-render-root>`. Exact anchors are
validated before the first write; applying twice yields identical source.
The added native test is part of `make test` and can be run separately as
`make build/host/avoid_video_test && build/host/avoid_video_test`. It uses the
original FakeGraph's distinct pending/flushed state, with normal/limited
budgets, failed flush/retry, manual map/text movement, unknown geometry,
one-pixel intersections and successive fade-out flushes. Existing ordinary
overlays keep their upstream behavior because the flag defaults to 0.

Host test binaries are not production artifacts. A vehicle package must be
built with the supported Ubuntu 18.04 GCC 7.5/glibc 2.27 target toolchain.
The overlay and modified native source remain GPL-3.0-or-later; the JS client
keeps its existing MPL-2.0 licence. Full corresponding source includes this
test and the native protocol documentation.
