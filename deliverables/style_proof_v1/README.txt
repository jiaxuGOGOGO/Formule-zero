style_proof_v1  风格验证件 v1（A-002 收口版）
生成日期：2026-12-11    单位：相对单位    坐标：Y 朝上，车头/行驶方向 = +Z

models/        OBJ 与同名 MTL 必须放在同一文件夹
  v1_car_body.obj / .mtl        车体+四轮，744 三角，包围盒 0.75(X) x 0.35(Y) x 1.50(Z)
                                材质槽：Body_MossGreen / Front_Scarlet / Tyre_Black / Rim_Steel
  v1_track_module.obj / .mtl    赛道块，936 三角，12(X) x 6.4(Y) x 12(Z)，沿 Z 每 12 拼接
                                材质槽：Trk_Asphalt / Trk_Concrete / Trk_Scarlet / Trk_Steel / Trk_Moss
vfx/           1024x1024 RGBA 透明 PNG
  vfx_speed_lines_1024.png   速度线
  vfx_brake_glow_1024.png    刹车灯泛光
  vfx_heat_haze_1024.png     热浪（alpha 上限约 32%）
  vfx_wind_lines_1024.png    风线
screenshots/   Blender 渲染的等轴测图（非 Unity 截图）
  v1_car_iso.png
  v1_track_module_iso.png

待 Unity 实测确认（未写入 handoff）：wheelbase=1.0  wheel_diameter=0.28  wheel_width=0.065
  track_width(轮心)=0.685  car_body_width=0.62  ground_clearance=0.03

SHA256 见 SHA256SUMS.txt
