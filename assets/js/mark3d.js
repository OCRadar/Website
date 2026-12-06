/* OCRadar: the 3D mark.
   The mark's three pieces (two open rings and a half disc) are built
   here as soft solids and drawn with plain WebGL, so there is no
   library and no scene file to fetch. Every edge is filleted: the
   corners of each piece are rounded as they are in the flat logo, and
   the faces roll over into the walls. It is shaded like soft clay, in
   the logo's own gradient all the way round, with no gloss. The model
   rests turned a little away, sways gently, and turns to follow a mouse.
   If it cannot be drawn, #mark gets .fallback and the flat mark shows. */
(() => {
    "use strict";

    const mark = document.getElementById("mark");
    const canvas = mark && mark.querySelector("canvas");
    if (!canvas) return;
    const fail = () => mark.classList.add("fallback");

    const gl = canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) { fail(); return; }

    /* ---- The mark's measurements, shared with the flat logo ---- */
    const DEG = Math.PI / 180;
    const MOUTH = 38 * DEG;                 // the opening, each side of the axis
    const OFF = [15, -3];                   // moves the optical centre to the origin
    const HALF = 25;                        // half the model's depth
    const CORNER = 14;                      // rounding of each piece's corners, seen from the front
    const FILLET = 12;                      // rounding where a face meets a wall
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const PARTS = [
        { r0: 131, r1: 187, stops: ["#F7B490", "#A862BA", "#6431C8"] },
        { r0: 66,  r1: 122, stops: ["#F9BD97", "#C27AAE", "#8348CC"] },
        { r0: 0,   r1: 57,  stops: ["#FDCBA5", "#F4AE93", "#E58E8C"] },
    ];

    /* ---- Geometry ---- */
    // The outline of a piece seen from the front, anticlockwise, as
    // points with their outward normals. Corners are arcs of CORNER.
    const outline = (r0, r1) => {
        const pts = [];
        const at = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
        const add = (x, y, na) => pts.push([x, y, Math.cos(na), Math.sin(na)]);
        // An arc of the piece itself, about the centre. Outward is away
        // from the centre on an outer edge and toward it on an inner one.
        const sweep = (r, a0, a1, inner) => {
            const n = Math.max(2, Math.round(Math.abs(a1 - a0) / (2.5 * DEG)));
            for (let i = 1; i < n; i++) {
                const a = a0 + (a1 - a0) * i / n;
                add(...at(r, a), inner ? a + Math.PI : a);
            }
        };
        // A rounded corner: centre c, normal turning from n0 to n1.
        const corner = (c, n0, n1) => {
            for (let i = 0; i <= 8; i++) {
                const a = n0 + (n1 - n0) * i / 8;
                add(c[0] + CORNER * Math.cos(a), c[1] + CORNER * Math.sin(a), a);
            }
        };
        const Q = Math.PI / 2;
        if (r0 === 0) {
            // Half disc: the arc, then back along the straight cut.
            const f = Math.asin(CORNER / (r1 - CORNER));
            const a0 = MOUTH + f, a1 = MOUTH + Math.PI - f;
            sweep(r1, a0, a1, false);
            corner(at(r1 - CORNER, a1), a1, MOUTH + 3 * Q);
            corner(at(r1 - CORNER, a0), MOUTH + 3 * Q, a0 + 2 * Math.PI);
        } else {
            // Open ring: outer arc, lower end, inner arc back, upper end.
            const fo = Math.asin(CORNER / (r1 - CORNER));
            const fi = Math.asin(CORNER / (r0 + CORNER));
            const top = MOUTH, bot = 2 * Math.PI - MOUTH;
            sweep(r1, top + fo, bot - fo, false);
            corner(at(r1 - CORNER, bot - fo), bot - fo, bot + Q);
            corner(at(r0 + CORNER, bot - fi), bot + Q, bot - fi + Math.PI);
            sweep(r0, bot - fi, top + fi, true);
            corner(at(r0 + CORNER, top + fi), top + fi + Math.PI, top + 3 * Q);
            corner(at(r1 - CORNER, top + fo), top + 3 * Q, top + fo + 2 * Math.PI);
        }
        return pts;
    };

    // Triangulate a simple anticlockwise polygon by clipping ears.
    const triangulate = (poly) => {
        const out = [];
        const id = poly.map((_, i) => i);
        const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        let guard = poly.length * poly.length;
        while (id.length > 3 && guard-- > 0) {
            let cut = false;
            for (let i = 0; i < id.length; i++) {
                const ia = id[(i + id.length - 1) % id.length], ib = id[i], ic = id[(i + 1) % id.length];
                const a = poly[ia], b = poly[ib], c = poly[ic];
                if (cross(a, b, c) <= 1e-9) continue;
                let clear = true;
                for (const j of id) {
                    if (j === ia || j === ib || j === ic) continue;
                    const p = poly[j];
                    if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) { clear = false; break; }
                }
                if (!clear) continue;
                out.push(ia, ib, ic);
                id.splice(i, 1);
                cut = true;
                break;
            }
            if (!cut) id.splice(0, 1);      // a degenerate sliver: drop a point and go on
        }
        if (id.length === 3) out.push(id[0], id[1], id[2]);
        return out;
    };

    const build = (part) => {
        const line = outline(part.r0, part.r1);
        const n = line.length;
        // Rows from the back face round to the front face. Each row is
        // the outline, drawn in a little where the fillet turns. The
        // fillet is not a quarter circle: its turn eases in and out, so
        // the curve leaves the wall and joins the face with no sudden
        // change in curvature, and no line shows where they meet.
        const STEPS = 14;
        const ease = (s) => s * s * (3 - 2 * s);
        const prof = [[0, 0, 0]];           // [inset, rise, turn] along the fillet
        {
            const SUB = 30, FINE = STEPS * SUB;
            let inset = 0, rise = 0;
            for (let i = 1; i <= FINE; i++) {
                const a = ease((i - 0.5) / FINE) * Math.PI / 2;
                inset += Math.sin(a);
                rise += Math.cos(a);
                if (i % SUB === 0) {
                    prof.push([inset, rise, ease(i / FINE) * Math.PI / 2]);
                }
            }
            const k = FILLET / inset;
            for (const q of prof) { q[0] *= k; q[1] *= k; }
        }
        const rows = [];
        for (let i = prof.length - 1; i >= 0; i--) {
            const [inset, rise, a] = prof[i];
            rows.push([inset, -(HALF - FILLET) - rise, Math.cos(a), -Math.sin(a)]);
        }
        for (const [inset, rise, a] of prof) {
            rows.push([inset, (HALF - FILLET) + rise, Math.cos(a), Math.sin(a)]);
        }
        const v = [];
        const idx = [];
        for (const [inset, z, nxy, nz] of rows) {
            for (const [x, y, nx, ny] of line) {
                v.push(x - nx * inset + OFF[0], y - ny * inset + OFF[1], z, nx * nxy, ny * nxy, nz);
            }
        }
        for (let r = 0; r < rows.length - 1; r++) {
            for (let k = 0; k < n; k++) {
                const a = r * n + k, b = r * n + (k + 1) % n;
                idx.push(a, b, a + n, b, b + n, a + n);
            }
        }
        // The two flat faces fill the first and last rows.
        const face = line.map(([x, y, nx, ny]) => [x - nx * FILLET, y - ny * FILLET]);
        const tris = triangulate(face);
        const lastRow = (rows.length - 1) * n;
        for (let i = 0; i < tris.length; i += 3) {
            idx.push(lastRow + tris[i], lastRow + tris[i + 1], lastRow + tris[i + 2]);
            idx.push(tris[i], tris[i + 2], tris[i + 1]);
        }
        return { v: new Float32Array(v), idx: new Uint16Array(idx) };
    };

    /* ---- Shaders ---- */
    const VERT = `
        attribute vec3 aPos;
        attribute vec3 aNor;
        uniform mat4 uProj;
        uniform mat3 uRot;
        uniform vec3 uShift;
        varying vec3 vObj;
        varying vec3 vNor;
        varying float vFront;
        void main() {
            vObj = aPos;
            vFront = aNor.z;
            vNor = uRot * aNor;
            gl_Position = uProj * vec4(uRot * aPos + uShift, 1.0);
        }`;
    const FRAG = `
        precision mediump float;
        uniform vec3 uC0, uC1, uC2;
        uniform float uSpan, uHalf;
        uniform vec2 uOff;
        varying vec3 vObj;
        varying vec3 vNor;
        varying float vFront;
        void main() {
            // One colour all the way round: the flat logo's gradient,
            // peach at the top right and violet at the bottom left.
            float t = clamp(0.56 - dot(vObj.xy - uOff, vec2(0.7071)) / (1.8 * uSpan), 0.0, 1.0);
            vec3 col = t < 0.5 ? mix(uC0, uC1, t * 2.0) : mix(uC1, uC2, t * 2.0 - 1.0);

            vec3 n = normalize(vNor);
            // A big soft light from the upper left, wrapping round the form.
            float wrap = dot(n, normalize(vec3(-0.50, 0.68, 0.54))) * 0.5 + 0.5;
            float light = smoothstep(0.12, 0.88, wrap);
            // Shade keeps its colour: it deepens and saturates toward
            // violet instead of greying, the way soft clay does.
            vec3 shade = mix(col * col * 1.06, vec3(0.30, 0.15, 0.58), 0.16);
            vec3 c = mix(shade, col, light);
            // A broad, soft sheen on the edges that face the light.
            c += vec3(1.0, 0.96, 0.94) * pow(wrap, 5.0) * 0.11 * (1.0 - 0.75 * smoothstep(0.0, 1.0, vFront));
            // Lilac light bounced up from the stage beneath.
            c += vec3(0.62, 0.50, 0.90) * max(-n.y, 0.0) * 0.10;
            // The walls deepen toward the back, where the pieces sit close.
            float depth = clamp((uHalf - vObj.z) / (2.0 * uHalf), 0.0, 1.0);
            float wallness = 1.0 - smoothstep(0.0, 1.0, abs(vFront));
            c *= 1.0 - 0.22 * wallness * depth;
            gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`;

    const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs) { fail(); return; }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { fail(); return; }
    gl.useProgram(prog);

    const U = (name) => gl.getUniformLocation(prog, name);
    const u = {
        proj: U("uProj"), rot: U("uRot"), shift: U("uShift"), off: U("uOff"),
        c0: U("uC0"), c1: U("uC1"), c2: U("uC2"), span: U("uSpan"), half: U("uHalf"),
    };
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aNor = gl.getAttribLocation(prog, "aNor");

    const meshes = PARTS.map((part) => {
        const g = build(part);
        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, g.v, gl.STATIC_DRAW);
        const ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.idx, gl.STATIC_DRAW);
        return { vbo, ibo, count: g.idx.length, part, stops: part.stops.map(hex) };
    });

    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.uniform2f(u.off, OFF[0], OFF[1]);
    gl.uniform1f(u.half, HALF);

    /* ---- Camera ---- */
    const DIST = 1100;      // camera distance
    const FOCAL = 4.55;     // a long lens: about 480 units fill the stage
    const proj = new Float32Array(16);
    const setProj = () => {
        const near = 400, far = 1800;
        proj.fill(0);
        proj[0] = FOCAL * canvas.height / canvas.width;
        proj[5] = FOCAL;
        proj[10] = (far + near) / (near - far);
        proj[11] = -1;
        proj[14] = 2 * far * near / (near - far);
        gl.uniformMatrix4fv(u.proj, false, proj);
        gl.viewport(0, 0, canvas.width, canvas.height);
    };

    /* ---- Pose ---- */
    const REST = { yaw: -0.44, pitch: -0.24 };
    const pose = { yaw: REST.yaw, pitch: REST.pitch };
    const aim = { yaw: REST.yaw, pitch: REST.pitch };
    const rot = new Float32Array(9);

    const draw = (yaw, pitch, lift) => {
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
        // Rx(pitch) * Ry(yaw), column-major
        rot[0] = cy;       rot[1] = sx * sy;  rot[2] = -cx * sy;
        rot[3] = 0;        rot[4] = cx;       rot[5] = sx;
        rot[6] = sy;       rot[7] = -sx * cy; rot[8] = cx * cy;
        gl.uniformMatrix3fv(u.rot, false, rot);
        gl.uniform3f(u.shift, -10, lift, -DIST);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        for (const m of meshes) {
            gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
            gl.enableVertexAttribArray(aPos);
            gl.enableVertexAttribArray(aNor);
            gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
            gl.vertexAttribPointer(aNor, 3, gl.FLOAT, false, 24, 12);
            gl.uniform3fv(u.c0, m.stops[0]);
            gl.uniform3fv(u.c1, m.stops[1]);
            gl.uniform3fv(u.c2, m.stops[2]);
            gl.uniform1f(u.span, m.part.r1);
            gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
        }
    };

    /* ---- Running ---- */
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let onScreen = true;
    let frame = 0;
    let last = 0;
    let lost = false;

    const size = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
        if (!w || !h) return false;
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        setProj();
        return true;
    };

    const tick = (now) => {
        frame = 0;
        if (lost) return;
        const dt = Math.min((now - last) / 1000 || 0, 0.05);
        last = now;
        const t = now / 1000;
        const k = 1 - Math.exp(-dt * 5);
        pose.yaw += (aim.yaw - pose.yaw) * k;
        pose.pitch += (aim.pitch - pose.pitch) * k;
        draw(pose.yaw + Math.sin(t * 0.6) * 0.045, pose.pitch + Math.cos(t * 0.5) * 0.025, Math.sin(t * 0.8) * 4);
        if (onScreen && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const run = () => {
        if (still) { draw(REST.yaw, REST.pitch, 0); return; }
        if (!frame && onScreen && !document.hidden) frame = requestAnimationFrame(tick);
    };

    if (!size()) { fail(); return; }
    draw(REST.yaw, REST.pitch, 0);
    mark.classList.add("live");

    if ("ResizeObserver" in window) {
        new ResizeObserver(() => { if (size()) { if (still || !frame) draw(pose.yaw, pose.pitch, 0); } }).observe(canvas);
    }
    if ("IntersectionObserver" in window) {
        new IntersectionObserver((rows) => {
            onScreen = rows[0].isIntersecting;
            run();
        }).observe(canvas);
    }
    document.addEventListener("visibilitychange", run);

    if (!still) {
        // Turn to face a mouse. A finger has no resting position to follow.
        window.addEventListener("pointermove", (e) => {
            if (e.pointerType !== "mouse") return;
            const box = canvas.getBoundingClientRect();
            const dx = (e.clientX - (box.left + box.width / 2)) / (window.innerWidth / 2);
            const dy = (e.clientY - (box.top + box.height / 2)) / (window.innerHeight / 2);
            const clamp = (x) => Math.max(-1, Math.min(1, x));
            aim.yaw = REST.yaw + clamp(dx) * 0.5;
            aim.pitch = REST.pitch + clamp(dy) * 0.32;
        }, { passive: true });
        document.documentElement.addEventListener("pointerleave", () => {
            aim.yaw = REST.yaw;
            aim.pitch = REST.pitch;
        });
        run();
    }

    canvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        lost = true;
        mark.classList.remove("live");
        fail();
    });
})();
