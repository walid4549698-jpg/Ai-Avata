/* =====================================================================================
 * beaver.js — โมเดลอวาตาร์ 2 มิติ "น้องบีเวอร์ CPW" (สคริปต์ปกติ ไม่ใช่ ES module)
 * ใช้งานแบบ window.BeaverAvatar เพียวจาวาสคริปต์ + SVG ล้วน ไม่พึ่ง library ภายนอก
 * เปิดได้จากไฟล์ (file://) ตรง ๆ ไม่มี fetch / ไม่มีฟอนต์เว็บ
 *
 * โครงพิกัด: ตัวละครทั้งหมดวาดในพื้นที่ 2000x2000 (เหมือนภาพอ้างอิง ref/front.png เป๊ะ ๆ)
 * เพื่อให้ overlay ภาพอ้างอิง (?trace=1) วางทับตรงตำแหน่งได้โดยไม่ต้องแปลงพิกัด
 *
 * ---------------------------------------------------------------------------------
 * วิธีใช้งาน (Public API)
 * ---------------------------------------------------------------------------------
 *   const av = BeaverAvatar.create(containerElement, { background: true, trace: false });
 *     - containerElement : DOM element ที่จะใส่อวาตาร์ลงไป (จะเติมเต็มขนาดของ element นี้)
 *     - options.background : true (ค่าเริ่มต้น) = วาดฉากหลังในตัว, false = พื้นหลังโปร่งใส
 *     - options.trace : true = แสดงภาพอ้างอิง ref/front.png ทับแบบโปร่งแสง (ไว้เทียบความแม่นยำ)
 *     - options.traceSrc : ที่อยู่ภาพอ้างอิง (ค่าเริ่มต้น "ref/front.png") โหลดเฉพาะตอนเปิด trace
 *
 *   av.setEmotion(name, { instant: true })
 *     - name เป็นหนึ่งใน 'neutral' | 'happy' | 'surprised' | 'sad' | 'thinking'
 *     - ชื่อที่ไม่รู้จักจะถูกปัดเป็น 'neutral' โดยอัตโนมัติ
 *     - การเปลี่ยนอารมณ์จะค่อย ๆ ไล่ (tween) ประมาณ 250ms ไม่สลับกระทันหัน
 *     - ใส่ { instant: true } เพื่อให้ค่าปัจจุบันกระโดดไปเท่ากับเป้าหมายทันที ไม่ไล่ค่า
 *       (มีไว้สำหรับทดสอบ/ถ่ายภาพหน้าจอให้ได้ผลลัพธ์แน่นอนซ้ำได้)
 *
 *   av.setMouth(v, { instant: true })
 *     - v เป็นตัวเลข 0..1 (0 = ปากปิด/ยิ้มตามอารมณ์ปัจจุบัน, 1 = อ้าปากกว้างสุด)
 *     - ค่าที่ไม่ใช่ตัวเลข/เป็น NaN จะถูกปัดเป็น 0 โดยอัตโนมัติ (ไม่ทำให้ปากพังค้าง)
 *     - ใช้สำหรับทำ lip-sync แบบง่าย ผสมกับอารมณ์ปัจจุบันได้ทุกแบบ
 *     - ใส่ { instant: true } เพื่อข้ามการไล่ค่านุ่มนวล ให้ปากขยับทันที (ใช้ตอนทดสอบ)
 *
 *   av.setSpeaking(bool)
 *     - true = เพิ่มอาการพยักหน้า/ขยับหัวเล็กน้อยระหว่างพูด
 *     - false = กลับสู่ท่า idle ปกติ
 *
 *   av.setTrace(bool) / av.toggleTrace()
 *     - แสดง/ซ่อน/สลับภาพอ้างอิงที่วางทับตัวละคร (สำหรับ debug ความแม่นยำของเส้น ไม่ใช่ฟีเจอร์ท่าทาง)
 *
 *   av.destroy()
 *     - หยุด requestAnimationFrame และลบ DOM ที่สร้างไว้ทั้งหมดออกจาก container
 * ===================================================================================== */

(function (global) {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";

  // ---------- helper เล็ก ๆ สำหรับสร้าง element และ lerp ----------
  function el(tag, attrs, parent) {
    var e = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          e.setAttribute(k, attrs[k]);
        }
      }
    }
    if (parent) parent.appendChild(e);
    return e;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(v, lo, hi) {
    // ปลอดภัยจาก NaN: ถ้า v ไม่ใช่ตัวเลขที่ใช้ได้ ให้คืนค่า lo (ขอบล่าง) แทนที่จะปล่อยให้ NaN ไหลต่อ
    if (typeof v !== "number" || !isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  // ---------- ค่าพารามิเตอร์ของแต่ละอารมณ์ ----------
  // ทุกค่าเป็นตัวเลขล้วน เพื่อให้ไล่ค่า (tween) แบบ lerp ได้อย่างนุ่มนวล
  var EMOTIONS = {
    neutral: {
      browLY: 0, browRY: 0, browLRot: 0, browRRot: 0, browOpacity: 0,
      eyeSquint: 0, eyeBig: 1, eyeDroop: 0,
      gazeX: 0, gazeY: 0,
      mouthCurve: 0, mouthWidth: 1, mouthOffX: 0, mouthO: 0,
      cheekBoost: 0.15,
      headTilt: 0, headDropY: 0,
      armRaise: 0, bubble: 0
    },
    happy: {
      browLY: 0, browRY: 0, browLRot: 0, browRRot: 0, browOpacity: 0,
      eyeSquint: 1, eyeBig: 1.05, eyeDroop: 0,
      gazeX: 0, gazeY: 0,
      mouthCurve: 1, mouthWidth: 1.1, mouthOffX: 0, mouthO: 0,
      cheekBoost: 1,
      headTilt: 0, headDropY: -10,
      armRaise: 0, bubble: 0
    },
    surprised: {
      browLY: -8, browRY: -8, browLRot: 0, browRRot: 0, browOpacity: 1,
      eyeSquint: 0, eyeBig: 1.25, eyeDroop: 0,
      gazeX: 0, gazeY: -10,
      mouthCurve: 0, mouthWidth: 0.6, mouthOffX: 0, mouthO: 1,
      cheekBoost: 0.5,
      headTilt: 0, headDropY: -5,
      armRaise: 0, bubble: 0
    },
    sad: {
      // คิ้วเศร้า/กังวล: ปลายด้านในสูงขึ้นชัดเจน ปลายด้านนอกต่ำลง
      browLY: -2, browRY: -2, browLRot: -18, browRRot: 18, browOpacity: 1,
      eyeSquint: 0, eyeBig: 0.88, eyeDroop: 1,
      gazeX: 0, gazeY: 6,
      mouthCurve: -1, mouthWidth: 0.8, mouthOffX: 0, mouthO: 0,
      cheekBoost: 0.05,
      headTilt: 10, headDropY: 22,
      armRaise: 0, bubble: 0
    },
    thinking: {
      browLY: -8, browRY: 0, browLRot: -10, browRRot: 2, browOpacity: 1,
      eyeSquint: 0, eyeBig: 1, eyeDroop: 0,
      gazeX: -26, gazeY: -20,
      mouthCurve: 0.4, mouthWidth: 0.6, mouthOffX: 26, mouthO: 0,
      cheekBoost: 0.1,
      headTilt: -8, headDropY: 6,
      armRaise: 1, bubble: 1
    }
  };

  var PARAM_KEYS = Object.keys(EMOTIONS.neutral);

  // ตัวนับสำหรับสร้าง id ที่ไม่ซ้ำกัน เมื่อมีอวาตาร์หลายตัวในหน้าเดียวกัน (ป้องกัน id ชนกัน)
  var instanceCounter = 0;

  function create(container, options) {
    if (!container) throw new Error("BeaverAvatar.create ต้องการ container element");
    var opts = options || {};
    var showBg = opts.background !== false;
    var traceOn = !!opts.trace;
    var traceSrc = opts.traceSrc || "ref/front.png";

    // คำนำหน้า id เฉพาะของอินสแตนซ์นี้ ใช้กับทุก id/url(#...) ภายใน SVG ของตัวเอง
    // เพื่อไม่ให้ id ชนกับอวาตาร์ตัวอื่นที่อาจถูกสร้างพร้อมกันในหน้าเดียวกัน
    instanceCounter++;
    var uid = "bv" + instanceCounter + "_";
    function ID(name) { return uid + name; }
    function REF(name) { return "url(#" + uid + name + ")"; }

    // ---------- สร้างโครง DOM ----------
    var stage = document.createElement("div");
    stage.className = "beaver-stage" + (showBg ? "" : " no-bg");

    if (showBg) {
      var bg = document.createElement("div");
      bg.className = "beaver-bg";
      bg.innerHTML =
        '<div class="lamp l1"></div>' +
        '<div class="lamp l2"></div>' +
        '<div class="lamp l3"></div>' +
        '<div class="window"></div>' +
        '<div class="shelf"></div>' +
        '<div class="plant"></div>';
      stage.appendChild(bg);
    }

    var wrap = document.createElement("div");
    wrap.className = "beaver-char-wrap";
    stage.appendChild(wrap);

    // พื้นที่พิกัดตัวละคร: 2000x2000 เหมือนภาพอ้างอิง ref/front.png เป๊ะ ๆ
    var svg = el("svg", {
      viewBox: "0 0 2000 2000",
      preserveAspectRatio: "xMidYMid meet"
    });
    wrap.appendChild(svg);

    container.appendChild(stage);

    // ---------- defs: gradients + filters ----------
    var defs = el("defs", null, svg);

    function linGrad(name, stops, x1, y1, x2, y2) {
      var g = el("linearGradient", { id: ID(name), x1: x1, y1: y1, x2: x2, y2: y2 }, defs);
      stops.forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": s[1] }, g);
      });
      return g;
    }
    function radGrad(name, stops, cx, cy, r, fx, fy) {
      var g = el("radialGradient", { id: ID(name), cx: cx || "35%", cy: cy || "30%", r: r || "75%", fx: fx || "28%", fy: fy || "22%" }, defs);
      stops.forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": s[1] }, g);
      });
      return g;
    }
    // ไล่เฉดแบบพิกัดสัมบูรณ์ (userSpaceOnUse) ใช้กับ "วัสดุหลัก" สีฟ้าที่ใช้ร่วมกันหลายชิ้น (หัว/ตัว/แขน/ขา)
    // เพื่อให้ทิศแสงสม่ำเสมอกันทั้งตัว ไม่ให้แขน/ไหล่ดูเป็นทรงกลมลอยแยกจากตัว (ปัญหา "ข้อต่อหุ่นยนต์")
    function radGradAbs(name, stops, cx, cy, r, fx, fy) {
      var g = el("radialGradient", {
        id: ID(name), gradientUnits: "userSpaceOnUse",
        cx: cx, cy: cy, r: r, fx: fx, fy: fy
      }, defs);
      stops.forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": s[1] }, g);
      });
      return g;
    }

    // =====================================================================
    // วัสดุ (สี/ไล่เฉด) — สัดส่วนและตำแหน่งทั้งหมดวัดจาก ref/front.png (2000x2000)
    // หลักแสง: สว่างกลาง-บนซ้ายนิด ๆ เข้มที่ขอบ ทั้งสองข้างใกล้เคียงกัน (ไม่ให้แขนซ้าย/ขวาสีต่างกัน)
    // =====================================================================
    var BLUE_STOPS = [["0%", "#93D4F7"], ["58%", "#5FB4E8"], ["100%", "#3B8DCD"]];
    radGradAbs("gHead", BLUE_STOPS, 1000, 760, 640, 880, 640);   // หัว
    radGradAbs("gBody", BLUE_STOPS, 1000, 1330, 560, 900, 1200); // ลำตัว
    radGrad("gLimb", [["0%", "#86CBF2"], ["60%", "#5AAFE5"], ["100%", "#3A88C6"]], "42%", "30%", "85%", "38%", "22%"); // แขน/ขา
    radGrad("gBelly", [["0%", "#FBF0D6"], ["70%", "#F1DEB4"], ["100%", "#E2C796"]], "40%", "30%", "75%");
    radGrad("gMuzzle", [["0%", "#9AD8F8"], ["60%", "#6BBAEB"], ["100%", "#4F9FD8"]], "40%", "25%", "80%");
    radGrad("gHat", [["0%", "#FFC68A"], ["50%", "#F99A48"], ["100%", "#E9782C"]], "35%", "22%", "80%");
    linGrad("gBrimFront", [["0%", "#FA9C4C"], ["100%", "#D8661C"]], "0%", "0%", "0%", "100%");
    radGrad("gRidge", [["0%", "#FFC992"], ["100%", "#F28B3A"]], "35%", "20%", "90%");
    radGrad("gLampOuter", [["0%", "#FFB777"], ["100%", "#EA7A2A"]], "35%", "25%", "75%");
    radGrad("gLampInner", [["0%", "#FFF0D8"], ["70%", "#F8D3A4"], ["100%", "#EDB984"]], "35%", "25%", "75%");
    radGrad("gPaw", [["0%", "#5B3B2D"], ["60%", "#3E2A22"], ["100%", "#2A1A14"]], "35%", "25%", "80%");
    radGrad("gNose", [["0%", "#3A2622"], ["55%", "#151010"], ["100%", "#050303"]], "32%", "22%", "85%");
    linGrad("gEye", [["0%", "#24150E"], ["55%", "#4A2C1A"], ["100%", "#8A5532"]], "0%", "0%", "0%", "100%");
    linGrad("gTooth", [["0%", "#FFFFFF"], ["100%", "#EDE5D3"]], "0%", "0%", "100%", "0%");

    var shadowFilter = el("filter", { id: ID("softShadow"), x: "-50%", y: "-50%", width: "200%", height: "200%" }, defs);
    el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: "18" }, shadowFilter);
    var smallBlur = el("filter", { id: ID("smallBlur"), x: "-50%", y: "-50%", width: "200%", height: "200%" }, defs);
    el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: "9" }, smallBlur);
    // เงาตกกระทบของแขน (ทำให้แขนแยกจากลำตัวชัด ไม่กลืนเป็นแผ่นเดียว)
    var armShadow = el("filter", { id: ID("armShadow"), x: "-40%", y: "-40%", width: "180%", height: "180%" }, defs);
    el("feDropShadow", { dx: 0, dy: 10, stdDeviation: 10, "flood-color": "#123a5e", "flood-opacity": 0.28 }, armShadow);

    // ---------- โครงกลุ่มหลัก ----------
    var breathe = el("g", { id: ID("breathe") }, svg);
    var CX = 1000;     // แนวกึ่งกลางตัว
    var FOOT_Y = 1910; // ระดับพื้น (จุดหมุนของการหายใจ)

    // เงาใต้เท้า
    el("ellipse", { cx: CX, cy: FOOT_Y, rx: 360, ry: 40, fill: "#15101a", opacity: 0.3, filter: REF("softShadow") }, breathe);

    // ---------- ขา: แท่งสั้นป้อมชิดกัน ปลายเท้าสีน้ำตาลโผล่ด้านหน้า (วาดก่อนลำตัว ให้ลำตัวทับโคนขา) ----------
    function buildLeg(x0, x1) {
      var g = el("g", {}, breathe);
      el("path", {
        d: "M" + (x0 + 6) + ",1600 L" + x0 + ",1850 Q" + x0 + "," + FOOT_Y + " " + (x0 + 60) + "," + FOOT_Y +
          " L" + (x1 - 60) + "," + FOOT_Y + " Q" + x1 + "," + FOOT_Y + " " + x1 + ",1850 L" + (x1 - 6) + ",1600 Z",
        fill: REF("gLimb")
      }, g);
      var mx = (x0 + x1) / 2;
      // ปลายเท้า: โดมสีน้ำตาลเข้มที่ขอบล่างด้านหน้า + ร่องนิ้วจาง ๆ
      el("path", {
        d: "M" + (mx - 72) + "," + (FOOT_Y - 2) + " Q" + (mx - 70) + "," + (FOOT_Y - 58) + " " + mx + "," + (FOOT_Y - 58) +
          " Q" + (mx + 70) + "," + (FOOT_Y - 58) + " " + (mx + 72) + "," + (FOOT_Y - 2) + " Z",
        fill: REF("gPaw")
      }, g);
      el("path", { d: "M" + (mx - 24) + "," + (FOOT_Y - 6) + " L" + (mx - 22) + "," + (FOOT_Y - 34), stroke: "#1E120D", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.6 }, g);
      el("path", { d: "M" + (mx + 24) + "," + (FOOT_Y - 6) + " L" + (mx + 22) + "," + (FOOT_Y - 34), stroke: "#1E120D", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.6 }, g);
      return g;
    }
    buildLeg(640, 892);
    buildLeg(1108, 1360);

    // ---------- ลำตัว: ทรงสี่เหลี่ยมมน แคบกว่าหัวเล็กน้อย (หัวกว้าง ~890 ตัวกว้าง ~820) ----------
    var bodyG = el("g", { id: ID("bodyG") }, breathe);
    el("path", {
      d: "M665,940 C800,915 1200,915 1335,940 " +
        "C1395,1050 1418,1250 1410,1450 " +
        "C1402,1610 1365,1700 1290,1730 " +
        "C1180,1752 1100,1742 1000,1730 " +
        "C900,1742 820,1752 710,1730 " +
        "C635,1700 598,1610 590,1450 " +
        "C582,1250 605,1050 665,940 Z",
      fill: REF("gBody")
    }, bodyG);
    // ร่องสะโพกจาง ๆ (รอยต่อลำตัว-ขา)
    el("path", {
      d: "M700,1722 C820,1745 900,1738 1000,1726 C1100,1738 1180,1745 1300,1722",
      fill: "none", stroke: "#2F7DBB", "stroke-width": 8, opacity: 0.3, "stroke-linecap": "round"
    }, bodyG);
    // ท้องครีม: วงรีใหญ่ เริ่มใต้คางพอดี กินเกือบเต็มลำตัว
    el("ellipse", { cx: CX, cy: 1318, rx: 272, ry: 272, fill: REF("gBelly") }, bodyG);
    // เงาที่หัวทอดลงบนอก (ครึ่งบนถูกหัวบัง เห็นแค่ขอบล่างนุ่ม ๆ) — แทนแถบมัวเดิม
    el("ellipse", { cx: CX, cy: 1022, rx: 330, ry: 34, fill: "#123a5e", opacity: 0.26, filter: REF("smallBlur") }, bodyG);

    // ---------- หัว (แยก group เพื่อโยก/เอียงได้) ----------
    var headPivot = el("g", { id: ID("headPivot") }, breathe);
    var headTiltG = el("g", { id: ID("headTilt") }, headPivot);
    var head = el("g", { id: ID("head") }, headTiltG);

    // ทรงหัว: กว้างตั้งแต่ใต้หมวก ข้างเกือบดิ่ง ป่องสุดที่แก้ม (~y800) แล้วมนเข้าที่คาง (เหมือนขนมปังก้อน)
    var HEAD_D = "M1000,430 C1240,430 1420,460 1432,600 " +
      "C1444,700 1458,790 1446,880 " +
      "C1432,965 1370,1005 1280,1016 " +
      "C1150,1030 850,1030 720,1016 " +
      "C630,1005 568,965 554,880 " +
      "C542,790 556,700 568,600 " +
      "C580,460 760,430 1000,430 Z";
    el("path", { d: HEAD_D, fill: REF("gHead") }, head);

    // ---------- หมวกนิรภัยแบบพอง: ขอบหลัง → โดม → สัน/ไฟ → ขอบหน้าเป็นท่อพองหนา ----------
    var hatG = el("g", { id: ID("hatG") }, head);
    var BRIM_CX = 1000, BRIM_CY = 450, BRIM_RX = 480, BRIM_RY = 105, BRIM_W = 90;
    // ขอบหมวกครึ่งหลัง (ส่วนใหญ่ถูกโดมบัง เห็นแค่ปลายสองข้าง)
    el("path", {
      d: "M" + (BRIM_CX - BRIM_RX) + "," + BRIM_CY + " A" + BRIM_RX + "," + BRIM_RY + " 0 0 1 " + (BRIM_CX + BRIM_RX) + "," + BRIM_CY,
      fill: "none", stroke: "#C65E1B", "stroke-width": BRIM_W, "stroke-linecap": "round"
    }, hatG);
    // โดม: กลมสูง ฐานโค้งลงตามขอบหมวกด้านหน้า (ไม่มีช่องว่างระหว่างโดมกับขอบ)
    var HAT_DOME_D = "M560,480 C560,215 765,62 1000,62 C1235,62 1440,215 1440,480 C1440,565 560,565 560,480 Z";
    var ridgeClip = el("clipPath", { id: ID("ridgeClip") }, defs);
    el("path", { d: HAT_DOME_D }, ridgeClip);
    el("path", { d: HAT_DOME_D, fill: REF("gHat") }, hatG);
    // ตะเข็บแนวตั้งของหมวกพอง
    el("path", { d: "M770,112 C690,210 655,340 662,500", fill: "none", stroke: "#D46E26", "stroke-width": 6, opacity: 0.4, "stroke-linecap": "round" }, hatG);
    el("path", { d: "M1230,112 C1310,210 1345,340 1338,500", fill: "none", stroke: "#D46E26", "stroke-width": 6, opacity: 0.4, "stroke-linecap": "round" }, hatG);
    // ไฮไลต์มุมบนซ้ายของโดม
    el("path", { d: "M640,400 C665,265 790,145 930,104", fill: "none", stroke: "#FFE5C2", "stroke-width": 18, opacity: 0.5, "stroke-linecap": "round" }, hatG);
    // สันกลาง: แถบนูนจากยอดลงมาถึงไฟ (clip ไว้ในโดม)
    el("rect", { x: 940, y: 30, width: 120, height: 330, rx: 60, fill: REF("gRidge"), stroke: "#DE7A2E", "stroke-width": 6, "clip-path": REF("ridgeClip") }, hatG);
    // ไฟหน้าหมวก: วงแหวนส้มพอง + จานครีมด้านใน
    el("circle", { cx: CX, cy: 345, r: 92, fill: REF("gLampOuter"), stroke: "#D8691F", "stroke-width": 6 }, hatG);
    el("circle", { cx: CX, cy: 345, r: 62, fill: REF("gLampInner"), stroke: "#E79A5C", "stroke-width": 4 }, hatG);
    el("ellipse", { cx: 976, cy: 318, rx: 22, ry: 13, fill: "#ffffff", opacity: 0.65 }, hatG);
    // ตัวอักษร CPW เล็ก ๆ ที่ข้างโดม (ด้านข้างหมวกคือที่อยู่จริงของโลโก้)
    el("text", {
      x: 1292, y: 318, "text-anchor": "middle",
      "font-family": "'Segoe Script','Brush Script MT',cursive",
      "font-size": 62, fill: "#1E3FA8", "font-style": "italic",
      transform: "rotate(20,1292,318)"
    }, hatG).textContent = "CPW";
    // ขอบหมวกครึ่งหน้า: ท่อพองหนา โค้งลงตรงกลาง (เห็นจากมุมสูงนิด ๆ)
    el("path", {
      d: "M" + (BRIM_CX - BRIM_RX) + "," + BRIM_CY + " A" + BRIM_RX + "," + BRIM_RY + " 0 0 0 " + (BRIM_CX + BRIM_RX) + "," + BRIM_CY,
      fill: "none", stroke: REF("gBrimFront"), "stroke-width": BRIM_W, "stroke-linecap": "round"
    }, hatG);
    // ไล่สีขอบหน้าแบบพิกัดสัมบูรณ์ (บนสว่าง ล่างเข้ม) ให้ดูเป็นท่อกลม
    var brimGrad = defs.querySelector("#" + ID("gBrimFront"));
    brimGrad.setAttribute("gradientUnits", "userSpaceOnUse");
    brimGrad.setAttribute("x1", 0); brimGrad.setAttribute("y1", 400);
    brimGrad.setAttribute("x2", 0); brimGrad.setAttribute("y2", 615);
    // เส้นไฮไลต์บนท่อขอบหมวก
    el("path", {
      d: "M" + (BRIM_CX - BRIM_RX + 4) + "," + (BRIM_CY - 22) + " A" + (BRIM_RX - 4) + "," + BRIM_RY + " 0 0 0 " + (BRIM_CX + BRIM_RX - 4) + "," + (BRIM_CY - 22),
      fill: "none", stroke: "#FFC48A", "stroke-width": 14, opacity: 0.55, "stroke-linecap": "round"
    }, hatG);

    // ---------- แก้ม: ก้นหอยชมพูสด เส้นหนา ปลายหางออกด้านล่าง ----------
    function spiralPath(turns, maxR, steps) {
      var d = "";
      for (var i = 0; i <= steps; i++) {
        var f = i / steps;
        var ang = f * turns * Math.PI * 2;
        var r = 6 + f * (maxR - 6);
        d += (i === 0 ? "M" : "L") + (Math.cos(ang) * r).toFixed(2) + "," + (Math.sin(ang) * r).toFixed(2) + " ";
      }
      return d;
    }
    var CHEEK_D = spiralPath(2.25, 58, 54);
    function spiral(mirror) {
      var cx = mirror ? (CX + 300) : (CX - 300);
      var g = el("g", { transform: "translate(" + cx + ",815) scale(" + (mirror ? -1 : 1) + ",1)" }, head);
      el("path", { d: CHEEK_D, stroke: "#EE6CA7", "stroke-width": 15, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, g);
      return g;
    }
    var cheekL = spiral(false);
    var cheekR = spiral(true);

    // ---------- ปากอ้า (อยู่หลังฟันและหลังปุ่มปาก) ----------
    var mouthOpenBack = el("ellipse", { fill: "#5A1E2A" }, head);
    var mouthTongue = el("ellipse", { fill: "#E4718B" }, head);

    // ---------- ฟันกระต่าย: สี่เหลี่ยมใหญ่สองซี่ชิดกัน (วาดก่อนปุ่มปาก ให้ปุ่มปากทับโคนฟัน) ----------
    var teethG = el("g", {}, head);
    el("rect", { x: 942, y: 808, width: 56, height: 130, rx: 10, fill: REF("gTooth") }, teethG);
    el("rect", { x: 1002, y: 808, width: 56, height: 130, rx: 10, fill: REF("gTooth") }, teethG);
    var teeth = teethG;

    // ---------- ปุ่มปาก (muzzle): ก้อนพองก้อนเดียว สะพานจมูกแคบด้านบน ป่องเป็นสองแก้มด้านล่าง ----------
    var MUZZLE_D = "M1000,682 C1062,682 1088,712 1094,742 " +
      "C1146,748 1168,800 1150,842 " +
      "C1134,878 1082,888 1040,872 " +
      "C1022,864 1010,846 1000,838 " +
      "C990,846 978,864 960,872 " +
      "C918,888 866,878 850,842 " +
      "C832,800 854,748 906,742 " +
      "C912,712 938,682 1000,682 Z";
    // เงาใต้ปุ่มปาก ให้ดูนูนออกจากหน้า
    el("path", { d: MUZZLE_D, fill: "#123a5e", opacity: 0.22, filter: REF("smallBlur"), transform: "translate(0,14)" }, head);
    el("path", { d: MUZZLE_D, fill: REF("gMuzzle") }, head);
    el("ellipse", { cx: 952, cy: 772, rx: 48, ry: 22, fill: "#ffffff", opacity: 0.16 }, head);
    // ตะเข็บกลางจากจมูกลงถึงฟัน
    el("path", { d: "M1000,738 L1000,836", stroke: "#3A88C6", "stroke-width": 5, opacity: 0.55, "stroke-linecap": "round" }, head);

    // ---------- จมูก: สามเหลี่ยมมนสีดำ ด้านบนกว้าง ปลายล่างมน ----------
    el("path", {
      d: "M946,690 C946,664 1054,664 1054,690 C1054,716 1022,744 1000,746 C978,744 946,716 946,690 Z",
      fill: REF("gNose")
    }, head);
    el("ellipse", { cx: 974, cy: 684, rx: 15, ry: 8, fill: "#ffffff", opacity: 0.6 }, head);

    // รอยยิ้ม/รอยเศร้าที่มุมล่างของปุ่มปาก (ไม่มีเส้นปากตอนปกติ)
    var creaseL = el("path", { fill: "none", stroke: "#2F6FA8", "stroke-width": 9, "stroke-linecap": "round", opacity: 0 }, head);
    var creaseR = el("path", { fill: "none", stroke: "#2F6FA8", "stroke-width": 9, "stroke-linecap": "round", opacity: 0 }, head);

    // ---------- คิ้ว: สั้น ชิดตา (อยู่ใต้ขอบหมวกพอดี) โผล่เฉพาะเศร้า/ตกใจ/กำลังคิด ----------
    var EYE_L_X = CX - 220, EYE_R_X = CX + 220, EYE_Y = 688;
    function buildBrow(mirror) {
      var cx = mirror ? (CX + 222) : (CX - 222);
      var g = el("g", { transform: "translate(" + cx + ",604)" }, head);
      el("path", { d: "M-34,8 Q0,-8 34,8", stroke: "#2F6FA8", "stroke-width": 13, fill: "none", "stroke-linecap": "round" }, g);
      if (mirror) g.setAttribute("transform", g.getAttribute("transform") + " scale(-1,1)");
      return { g: g, pivotX: 34 };
    }
    var browL = buildBrow(false);
    var browR = buildBrow(true);

    // ---------- ตา: วงรีน้ำตาลขอบดำ ล่างอมน้ำตาลอ่อน ไฮไลต์ขาวใหญ่ด้านบน ----------
    function buildEye(cx, cy, outerSign) {
      var g = el("g", { transform: "translate(" + cx + "," + cy + ")" }, head);
      var inner = el("g", {}, g);
      el("ellipse", { cx: 0, cy: 0, rx: 46, ry: 61, fill: "#1A0F0A" }, inner);
      var oval = el("ellipse", { cx: 0, cy: 2, rx: 40, ry: 54, fill: REF("gEye") }, inner);
      var hlBig = el("circle", { cx: 9, cy: -27, r: 15, fill: "#ffffff" }, inner);
      var hlSmall = el("circle", { cx: -15, cy: 26, r: 6, fill: "#ffffff", opacity: 0.55 }, inner);
      var happyArc = el("path", {
        d: "M-42,12 Q0,-36 42,12", stroke: "#2B1A12", "stroke-width": 19, fill: "none",
        "stroke-linecap": "round", opacity: 0
      }, g);
      // เปลือกตาใช้ไล่สีของหน้า (gHead แบบพิกัดสัมบูรณ์) จึงต้อง "หักล้าง" translate ของกลุ่มตา
      // (translate(-cx,-cy)) แล้ววาดด้วยพิกัดสัมบูรณ์ ไม่งั้นสีเปลือกตาจะเพี้ยนเป็นสีขอบหน้า (เข้มกว่าหน้า)
      var lidFix = "translate(" + (-cx) + "," + (-cy) + ")";
      var blinkLid = el("path", { fill: REF("gHead"), opacity: 0, transform: lidFix }, g);
      var mx = outerSign > 0 ? -1 : 1; // มุมนอกของเปลือกตาเศร้าอยู่ฝั่งเดียวกับมุมนอกของตาข้างนั้น
      function P(x, y) { return (cx + x * mx) + "," + (cy + y); }
      var sadLid = el("path", {
        d: "M" + P(-50, -26) + " Q" + P(0, -42) + " " + P(50, -58) + " L" + P(50, -84) + " Q" + P(0, -82) + " " + P(-50, -76) + " Z",
        fill: REF("gHead"), opacity: 0, transform: lidFix
      }, g);
      // เส้นตาปิด (ขนตา) ตอนกะพริบสุด ให้อ่านออกว่า "หลับตา" ไม่ใช่ตาหาย
      var closedLine = el("path", {
        d: "M-40,4 Q0,26 40,4", stroke: "#2B1A12", "stroke-width": 12, fill: "none",
        "stroke-linecap": "round", opacity: 0
      }, g);
      var tearHL = el("ellipse", { cx: outerSign * 38, cy: 44, rx: 7, ry: 9, fill: "#EAF6FF", opacity: 0 }, g);
      return { g: g, cx: cx, cy: cy, inner: inner, oval: oval, hlBig: hlBig, hlSmall: hlSmall, happyArc: happyArc, blinkLid: blinkLid, sadLid: sadLid, tearHL: tearHL, closedLine: closedLine };
    }
    var eyeL = buildEye(EYE_L_X, EYE_Y, -1);
    var eyeR = buildEye(EYE_R_X, EYE_Y, 1);

    // ---------- ฟองความคิด (thinking) ----------
    var bubbleG = el("g", { id: ID("bubbleG"), transform: "translate(1540,420)", opacity: 0 }, headPivot);
    el("circle", { cx: 0, cy: 90, r: 20, fill: "#ffffff", opacity: 0.92 }, bubbleG);
    el("circle", { cx: 46, cy: 36, r: 30, fill: "#ffffff", opacity: 0.92 }, bubbleG);
    var dotsG = el("g", { transform: "translate(110,-60)" }, bubbleG);
    el("ellipse", { cx: 0, cy: 0, rx: 98, ry: 74, fill: "#ffffff", opacity: 0.96 }, dotsG);
    var dot1 = el("circle", { cx: -40, cy: 0, r: 13, fill: "#6a5a8a" }, dotsG);
    var dot2 = el("circle", { cx: 0, cy: 0, r: 13, fill: "#6a5a8a" }, dotsG);
    var dot3 = el("circle", { cx: 40, cy: 0, r: 13, fill: "#6a5a8a" }, dotsG);

    // ---------- แขน: ท่อพองอ้วนสั้น ห้อยกางลงเฉียงเท่ากันสองข้าง + ถุงมือสีน้ำตาลเข้ม ----------
    // วาดในพิกัดท้องถิ่น "ชี้ลงตรง" แล้วหมุนทั้งกลุ่มรอบไหล่ (ทั้งสองข้างใช้รูปทรงเดียวกัน สมมาตรแน่นอน)
    // วาดหลังหัว เพื่อให้ตอนยกมือแตะคาง (thinking) อุ้งมืออยู่หน้าใบหน้า
    var ARM_SHOULDER_L = { x: 608, y: 1058 };
    var ARM_SHOULDER_R = { x: 1392, y: 1058 };
    var ARM_REST = 32;    // องศาที่แขนกางออกจากแนวดิ่ง
    var ARM_RAISE = 150;  // องศาที่แขนขวาหมุนเพิ่มตอนยกมือแตะคาง
    var ARM_D = "M-84,-4 Q0,-74 84,-4 L66,250 Q0,282 -66,250 Z";
    var PAW_D = "M-66,232 C-74,306 -46,362 0,364 C46,362 74,306 66,232 Q0,216 -66,232 Z";
    function buildArm(shoulder, angle) {
      var shadowWrap = el("g", { filter: REF("armShadow") }, breathe);
      var g = el("g", { transform: "translate(" + shoulder.x + "," + shoulder.y + ") rotate(" + angle + ")" }, shadowWrap);
      el("path", { d: ARM_D, fill: REF("gLimb") }, g);
      el("path", { d: PAW_D, fill: REF("gPaw") }, g);
      el("path", { d: "M-20,326 L-22,354", stroke: "#1E120D", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.6 }, g);
      el("path", { d: "M20,326 L22,354", stroke: "#1E120D", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.6 }, g);
      return g;
    }
    var armL = buildArm(ARM_SHOULDER_L, ARM_REST);
    var armR = buildArm(ARM_SHOULDER_R, -ARM_REST);

    // ---------- ภาพอ้างอิงโปร่งแสง (debug trace overlay) ----------
    var traceImg = el("image", {
      x: 0, y: 0, width: 2000, height: 2000,
      opacity: traceOn ? 0.45 : 0,
      style: "pointer-events:none"
    }, svg);
    // ใส่ที่อยู่ภาพเฉพาะตอนเปิด trace ครั้งแรก — หน้าที่ไม่ใช้ trace จะได้ไม่โหลดภาพ (และไม่เจอ 404)
    var traceLoaded = false;
    function ensureTraceImage() {
      if (traceLoaded) return;
      traceLoaded = true;
      traceImg.setAttribute("href", traceSrc);
      traceImg.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", traceSrc);
    }
    if (traceOn) ensureTraceImage();

    // ===================================================================
    // สถานะภายในสำหรับอนิเมชัน
    // ===================================================================
    var current = {};
    var target = {};
    PARAM_KEYS.forEach(function (k) { current[k] = EMOTIONS.neutral[k]; target[k] = EMOTIONS.neutral[k]; });

    var mouthV = 0, mouthVTarget = 0; // ความอ้าปาก 0..1 (ภายนอกสั่งผ่าน setMouth)
    var speaking = false;
    var currentEmotionName = "neutral";

    var blinkTimer = randRange(2500, 6000);
    var blinkPhase = 0; // 0 = ไม่กระพริบ, >0 กำลังกระพริบ (วินาทีที่เหลือ)
    var blinkQueue = 0; // จำนวนครั้งกระพริบที่เหลือ (double blink)

    var glanceTimer = randRange(3000, 7000);
    var glanceX = 0, glanceY = 0, glanceTarget = { x: 0, y: 0 }, glancePhase = 0;

    var t = 0; // เวลาสะสม (วินาที) สำหรับ breathing/sway/tail
    var lastTs = null;
    var rafId = null;
    var happyBounce = 0; // สปริงเด้งตอนเข้าสู่ happy

    function randRange(a, b) { return a + Math.random() * (b - a); }

    function setEmotion(name, emoOpts) {
      var e = EMOTIONS.hasOwnProperty(name) ? name : "neutral";
      if (e === "happy" && currentEmotionName !== "happy") happyBounce = 1;
      currentEmotionName = e;
      var src = EMOTIONS[e];
      PARAM_KEYS.forEach(function (k) { target[k] = src[k]; });
      // instant:true = ปรับค่าปัจจุบันให้ตรงเป้าหมายทันที ไม่ไล่ (tween) — มีไว้สำหรับทดสอบ/ถ่ายภาพหน้าจอ
      // ให้ได้ผลลัพธ์ที่แน่นอนซ้ำได้ (deterministic) ไม่ขึ้นกับจังหวะเวลาที่เรียก
      if (emoOpts && emoOpts.instant) {
        PARAM_KEYS.forEach(function (k) { current[k] = src[k]; });
        happyBounce = 0;
      }
    }

    function setMouth(v, mouthOpts) {
      // กัน NaN/ค่าที่ไม่ใช่ตัวเลข (เช่น setMouth(NaN) หรือ setMouth("abc")) ไม่ให้ไปค้างคาใน target
      // แล้วทำให้ปากพังถาวร เพราะ lerp(x, NaN, t) จะกลายเป็น NaN ตลอดไป
      var n = Number(v);
      mouthVTarget = isFinite(n) ? clamp(n, 0, 1) : 0;
      if (mouthOpts && mouthOpts.instant) mouthV = mouthVTarget;
    }

    function setSpeaking(v) {
      speaking = !!v;
    }

    function setTrace(v) {
      traceOn = !!v;
      if (traceOn) ensureTraceImage();
      traceImg.setAttribute("opacity", traceOn ? 0.45 : 0);
    }
    function toggleTrace() {
      setTrace(!traceOn);
      return traceOn;
    }

    // ---------- ปาก: รอยยิ้ม/เศร้าที่มุมมัซเซิล + ปากอ้า + ฟัน ----------
    function updateMouth(p, v) {
      var amt = p.mouthCurve; // -1..1 : บวก = ยิ้ม, ลบ = เศร้า
      var offX = p.mouthOffX;
      var mag = clamp(Math.abs(amt), 0, 1) * (1 - v);

      function crease(el2, cx) {
        var cy = 878;
        var yCtrl = cy - 22 * amt;
        var d = "M" + (cx - 28) + "," + cy + " Q" + cx + "," + yCtrl + " " + (cx + 28) + "," + cy;
        el2.setAttribute("d", d);
        el2.setAttribute("opacity", mag);
      }
      crease(creaseL, 868 + offX * 0.3);
      crease(creaseR, 1132 + offX * 0.3);

      // ปากอ้า: วงรีมืดใต้ฟัน ผสมกับทรงกลม (surprised 'o')
      var oBlend = p.mouthO;
      // ปากต้องกว้างกว่าฟัน (ฟันกว้าง ~116) และลงต่ำกว่าปลายฟัน ถึงจะมองเห็นตอนอ้า
      var w = 84 * p.mouthWidth;
      var openW = lerp(w, 72 + 14 * v, oBlend);
      var openRy = lerp(12 + 56 * v, 30 + 44 * v, oBlend);
      var cx = 1000 + offX * 0.4;
      var cy = 888 + openRy * 0.55;
      mouthOpenBack.setAttribute("cx", cx);
      mouthOpenBack.setAttribute("cy", cy);
      mouthOpenBack.setAttribute("rx", Math.max(2, openW));
      mouthOpenBack.setAttribute("ry", Math.max(2, openRy));
      mouthOpenBack.setAttribute("opacity", v);

      var tongueOpacity = clamp((v - 0.5) * 2, 0, 1);
      mouthTongue.setAttribute("cx", cx);
      mouthTongue.setAttribute("cy", cy + openRy * 0.45);
      mouthTongue.setAttribute("rx", Math.max(1, openW * 0.5));
      mouthTongue.setAttribute("ry", Math.max(1, openRy * 0.35));
      mouthTongue.setAttribute("opacity", tongueOpacity);

      var teethShow = 1 - v * 0.25;
      teeth.setAttribute("opacity", teethShow);
    }

    function updateEyeGaze(eye, gx, gy, big) {
      eye.inner.setAttribute("transform", "translate(" + gx * 0.4 + "," + gy * 0.4 + ") scale(" + big + ")");
    }

    function updateEyeLids(eye, blinkAmt, droop, happySquint) {
      // ไล่จากตาโอวัลธรรมดา → ตาโค้งดีใจ (arc) แทนที่กันทั้งหมด ไม่มีภาพซ้อน
      var arcAmt = clamp((happySquint - 0.3) / 0.5, 0, 1);
      eye.happyArc.setAttribute("opacity", arcAmt);
      eye.inner.setAttribute("opacity", 1 - arcAmt);

      // กระพริบตา: เปลือกตาฟ้าปิดจากบนลงล่างเต็มช่อง (ไม่ใช้ตอนตาโค้งดีใจ)
      var r = 50;
      var closeAmt = clamp(blinkAmt, 0, 1) * (1 - arcAmt);
      if (closeAmt > 0.02) {
        // ขอบล่างเปลือกตาเป็นครึ่งวงรีห้อยลง (สูง r+14) ปิดสุดที่ yCut=4 → ขอบล่าง ~y68 พ้นตาพอดี ไม่ทับแก้ม
        var yTop = -70, yCut = -70 + 74 * closeAmt;
        var ex = eye.cx, ey = eye.cy;
        eye.blinkLid.setAttribute("d", "M" + (ex - r) + "," + (ey + yTop) + " H" + (ex + r) + " V" + (ey + yCut) +
          " A" + r + "," + (r + 14) + " 0 0 1 " + (ex - r) + "," + (ey + yCut) + " Z");
        eye.blinkLid.setAttribute("opacity", 1);
        eye.closedLine.setAttribute("opacity", clamp((closeAmt - 0.6) / 0.3, 0, 1));
      } else {
        eye.blinkLid.setAttribute("opacity", 0);
        eye.closedLine.setAttribute("opacity", 0);
      }

      // เปลือกตาเศร้า (คงที่ ~30% จากบน เอียงลึกลงที่มุมนอก) + ประกายน้ำตาจาง ๆ
      var droopAmt = clamp(droop, 0, 1) * (1 - arcAmt);
      eye.sadLid.setAttribute("opacity", droopAmt);
      eye.tearHL.setAttribute("opacity", droopAmt * 0.8);
    }

    function frame(ts) {
      if (lastTs === null) lastTs = ts;
      var dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      t += dt;

      // ---- เลื่อนค่า current เข้าหา target (ไล่อารมณ์แบบนุ่มนวล ~250ms) ----
      var tweenK = 1 - Math.pow(0.001, dt / 0.25); // อัตราผสมแบบ exponential ให้ครบประมาณ 250ms
      PARAM_KEYS.forEach(function (k) {
        current[k] = lerp(current[k], target[k], tweenK);
      });
      mouthV = lerp(mouthV, mouthVTarget, 1 - Math.pow(0.001, dt / 0.09));

      happyBounce = lerp(happyBounce, 0, 1 - Math.pow(0.001, dt / 0.35));

      // ---- กระพริบตาแบบสุ่ม ----
      blinkTimer -= dt * 1000;
      if (blinkTimer <= 0 && blinkPhase <= 0) {
        blinkPhase = 0.12;
        blinkQueue = Math.random() < 0.25 ? 1 : 0; // บางครั้งกระพริบคู่
        blinkTimer = randRange(2500, 6000);
      }
      var blinkAmt = 0;
      if (blinkPhase > 0) {
        blinkPhase -= dt;
        var bt = 1 - Math.abs(blinkPhase / 0.06 - 1);
        blinkAmt = clamp(bt, 0, 1);
        if (blinkPhase <= 0 && blinkQueue > 0) {
          blinkQueue--;
          blinkPhase = 0.12;
          blinkTimer = 180; // รอสั้น ๆ ก่อนกระพริบรอบสอง
        }
      }

      // ---- ชำเลืองมองเป็นครั้งคราว ----
      glanceTimer -= dt * 1000;
      if (glanceTimer <= 0 && glancePhase <= 0) {
        glancePhase = randRange(0.6, 1.2);
        glanceTarget.x = randRange(-14, 14);
        glanceTarget.y = randRange(-4, 4);
        glanceTimer = randRange(3000, 7000);
      }
      if (glancePhase > 0) {
        glancePhase -= dt;
        glanceX = lerp(glanceX, glanceTarget.x, 0.08);
        glanceY = lerp(glanceY, glanceTarget.y, 0.08);
      } else {
        glanceX = lerp(glanceX, 0, 0.05);
        glanceY = lerp(glanceY, 0, 0.05);
      }

      var p = current;

      // ---- หายใจเข้าออก (scale/translate เบา ๆ รอบ 3.5s) ----
      var breathePhase = Math.sin((t / 3.5) * Math.PI * 2);
      var scaleY = 1 + breathePhase * 0.016;
      var scaleX = 1 - breathePhase * 0.009;
      var bounceY = -happyBounce * 34;
      // หายใจโดยยึดเท้าเป็นจุดหมุน (ตัวไม่เลื่อนซ้ายขวา เท้าไม่ลอย)
      breathe.setAttribute("transform", "translate(0," + bounceY + ") translate(" + CX + "," + FOOT_Y + ") scale(" + scaleX + "," + scaleY + ") translate(" + (-CX) + "," + (-FOOT_Y) + ")");

      // ---- โยกหัวเบา ๆ + เอียงตามอารมณ์ ----
      var sway = Math.sin((t / 4.2) * Math.PI * 2) * 2.4;
      var speakBob = speaking ? Math.sin(t * 9) * 8 + Math.sin(t * 5.3) * 4 : 0;
      var speakTilt = speaking ? Math.sin(t * 4.1) * 2 : 0;
      var totalAngle = sway + p.headTilt + speakTilt;
      headTiltG.setAttribute("transform", "rotate(" + totalAngle + "," + CX + ",1000) translate(0," + (p.headDropY + speakBob) + ")");

      // ---- คิ้ว ----
      browL.g.setAttribute("opacity", p.browOpacity);
      browR.g.setAttribute("opacity", p.browOpacity);
      // หมายเหตุ: transform ฐาน (translate+scale mirror) ถูกตั้งไว้ตอนสร้างแล้ว ที่เหลือคือหมุน/ขยับตามอารมณ์
      // เพิ่ม transform ย่อยสำหรับ path เองแทน เพื่อไม่ไปทับ transform มิเรอร์ของ group หลัก
      var browLPath = browL.g.firstChild;
      var browRPath = browR.g.firstChild;
      browLPath.setAttribute("transform", "translate(0," + p.browLY + ") rotate(" + p.browLRot + "," + browL.pivotX + ",10)");
      browRPath.setAttribute("transform", "translate(0," + p.browRY + ") rotate(" + (-p.browRRot) + "," + browR.pivotX + ",10)");

      // ---- ตา: ตำแหน่งมอง (อารมณ์ + ชำเลืองมอง) ----
      var gx = p.gazeX + glanceX;
      var gy = p.gazeY + glanceY;
      updateEyeGaze(eyeL, gx, gy, p.eyeBig);
      updateEyeGaze(eyeR, gx, gy, p.eyeBig);
      updateEyeLids(eyeL, blinkAmt, p.eyeDroop, p.eyeSquint);
      updateEyeLids(eyeR, blinkAmt, p.eyeDroop, p.eyeSquint);

      // ---- แก้ม ----
      var cheekOpacity = 0.85 + p.cheekBoost * 0.15;
      var cheekScale = 1 + p.cheekBoost * 0.08;
      cheekL.setAttribute("opacity", cheekOpacity);
      cheekR.setAttribute("opacity", cheekOpacity);

      // ---- ปาก (ผสมกับความอ้าปากจาก setMouth) ----
      updateMouth(p, mouthV);

      // ---- แขน: แกว่งเบา ๆ ตามจังหวะหายใจ + แขนขวายกแตะคาง (thinking) ----
      var armSwing = breathePhase * 1.5;
      armL.setAttribute("transform", "translate(" + ARM_SHOULDER_L.x + "," + ARM_SHOULDER_L.y + ") rotate(" + (ARM_REST + armSwing) + ")");
      armR.setAttribute("transform", "translate(" + ARM_SHOULDER_R.x + "," + ARM_SHOULDER_R.y + ") rotate(" + (-ARM_REST - armSwing + p.armRaise * ARM_RAISE) + ")");

      // ---- ฟองความคิด ----
      bubbleG.setAttribute("opacity", p.bubble);
      dot1.setAttribute("cy", Math.sin(t * 6) * 6);
      dot2.setAttribute("cy", Math.sin(t * 6 + 1) * 6);
      dot3.setAttribute("cy", Math.sin(t * 6 + 2) * 6);

      rafId = requestAnimationFrame(frame);
    }

    rafId = requestAnimationFrame(frame);

    function destroy() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      if (stage.parentNode) stage.parentNode.removeChild(stage);
    }

    return {
      setEmotion: setEmotion,
      setMouth: setMouth,
      setSpeaking: setSpeaking,
      setTrace: setTrace,
      toggleTrace: toggleTrace,
      destroy: destroy
    };
  }

  global.BeaverAvatar = { create: create };
})(window);
