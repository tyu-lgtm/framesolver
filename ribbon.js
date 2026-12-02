/* Gen NX と同じリボン・メニュータブ・クイックアクセスツールバー。
 * タブ・グループ・ボタン・▾ の中身・並び・改行位置は、このPCの Gen NX 本体の画面を撮って写した（2026-12-01, gennx_ref/）。
 * アイコンは、このPCに入っている Gen NX の SVG（C:\Program Files\MIDAS\MIDAS GEN NX\SVG）をサーバーの /gxicon/ から
 * その場で読む（リポジトリには入れない）。Gen NX が無いPCでは自作の線画に切り替わる。
 * 機能がまだ無いボタンは押すと「まだありません」とメッセージウィンドウに出す（一覧は docs/GenNX差分.md）。
 * Gen NX で灰色（使えない）のボタンは、同じく灰色にする。
 *
 * このファイルは index.html の #ribbon の直後で読み、古いリボンは隠して残す（古い部品の id を他のファイルが使うため）。
 */
"use strict";
(function () {
  const RM = "RibbonMenu/";
  // ---- 記法: [ラベル（\n で改行）, アイコン, 動作, ▾の中身 or null, 旗] ／ ▾の中身: [ラベル, アイコン, 動作] or "-"（区切り）
  // 動作: dlg:キー（入力画面）/ v:視点 / sm:選択モード / cm:マウス操作 / tbl:表 / click:id / tgl:id / fn:名前 / na（未対応） / g（灰色）
  const NE = n => RM + "NodeElement/ico24_nodeelement_" + n + ".svg", VW = n => RM + "View/" + n + ".svg", TB = n => RM + "ToolBar/" + n + ".svg";
  const PR = n => RM + "Properties/" + n + ".svg", BD = n => RM + "Boundary/" + n + ".svg", LD = n => RM + "Load/" + n + ".svg";
  const RS = n => RM + "Result/ico24_results_" + n + ".svg", AN = n => RM + "Analysis/" + n + ".svg", ST = n => RM + "structure/" + n + ".svg";
  const PJ = n => RM + "Project/" + n + ".svg", QY = n => RM + "Query/" + n + ".svg", AP = n => RM + "Apps/" + n + ".svg", MN = n => RM + "Main/" + n + ".svg";
  const PO = n => RM + "PushOver/ico24_pushover_" + n + ".svg", DS = n => RM + "Design/" + n + ".svg";

  const TABS = [
    { id: "project", t: "プロジェクト", g: [
      ["管理情報", [["プロジェクト情報", MN("ico24_burger_projectinformation"), "dlg:projInfo"], ["プレファレンス", PJ("ico24_tools_setting_preference"), "na"],
        ["プロジェクト\n入力状況", PJ("ico24_query_status_projectstatus"), "dlg:projStatus"]]],
      ["基本設定", [["単位系", PJ("ico24_tools_setting_unitsystem"), "dlg:units"]]]] },
    { id: "view", t: "表示", g: [
      ["表示", [
        ["表示", TB("ico24_view_dynamicview_initialview"), null, [["初期画面", TB("ico24_view_dynamicview_initialview"), "v:fit"], ["前画面を表示", TB("ico24_view_dynamicview_previousview"), "fn:prevView"], ["再描画", TB("ico24_view_dynamicview_redraw"), "fn:redraw"]]],
        ["視点", VW("ico24_view_dynamicview_viewpoint"), null, [["アイソメ図", TB("ico24_view_dynamicview_iso"), "v:iso"], ["上部", TB("ico24_view_dynamicview_top+z"), "v:top"], ["下部", VW("ico24_view_dynamicview_bottom-z"), "v:bottom"],
          ["左側", VW("ico24_view_dynamicview_left-x"), "v:left"], ["右側", TB("ico24_view_dynamicview_right+x"), "v:right"], ["正面", TB("ico24_view_dynamicview_front-y"), "v:front"], ["背面", VW("ico24_view_dynamicview_rear+y"), "v:back"], ["視点設定", VW("ico24_view_dynamicview_angle"), "na"]]],
        ["移動", TB("ico24_view_dynamicview_pan"), null, [["画面移動(マウス)", TB("ico24_view_dynamicview_pan"), "cm:pan"], ["左", VW("ico24_view_dynamicview_panleft"), "fn:panL"], ["右", VW("ico24_view_dynamicview_panright"), "fn:panR"], ["上", VW("ico24_view_dynamicview_panup"), "fn:panU"], ["下", VW("ico24_view_dynamicview_pandown"), "fn:panD"]]],
        ["ズーム", TB("ico24_view_dynamicview_zoom"), null, [["ズーム(マウス)", TB("ico24_view_dynamicview_zoom"), "cm:zoom"], ["ズームフィット", TB("ico24_view_dynamicview_fit"), "v:fit"], ["ズームウィンドウ", TB("ico24_view_dynamicview_window"), "na"],
          ["ズーム拡大", TB("ico24_view_dynamicview_in"), "fn:zoomIn"], ["ズーム縮小", TB("ico24_view_dynamicview_out"), "fn:zoomOut"], ["自動フィット", TB("ico24_view_dynamicview_autofitting"), "na"]]],
        ["回転", TB("ico24_view_dynamicview_rotate"), null, [["回転", TB("ico24_view_dynamicview_rotate"), "cm:rotate"], ["左に回転", VW("ico24_view_dynamicview_rotateleft"), "fn:rotL"], ["右に回転", VW("ico24_view_dynamicview_rotateright"), "fn:rotR"], ["上に回転", VW("ico24_view_dynamicview_rotateup"), "fn:rotU"], ["下に回転", VW("ico24_view_dynamicview_rotatedown"), "fn:rotD"]]],
        ["登録平面", VW("ico24__structure_ucsplan_choosenamedplane"), null, [["登録画面", TB("ico24_view_dynamicview_namedview"), "na"], ["登録平面", VW("ico24__structure_ucsplan_choosenamedplane"), "na"]]],
        ["キャプチャー", VW("ico24_project_capture"), null, [["キャプチャー", VW("ico24_project_capture"), "fn:capture"], ["ｷｬﾌﾟﾁｬｰｵﾌﾟｼｮﾝ", VW("ico24_project_captureoption"), "na"]]],
        ["施工ステージ\nビューオプション", VW("ico24_view_view_viewoptionsforcs"), "g"]]],
      ["ディスプレイ", [
        ["ディスプレイ", TB("ico24_view_display_display"), null, [["ディスプレイ", TB("ico24_view_display_display"), "dlg:display"], ["ディスプレイ・オプション", TB("ico24_view_display_displayoption"), "dlg:display"]]],
        ["隠線除去表示", TB("ico24_view_renderview_hidden"), null, [["隠線除去表示", TB("ico24_view_renderview_hidden"), "fn:tglHidden", "hidden"], ["要素縮小表示", TB("ico24_view_renderview_shrink"), "fn:tglShrink", "shrink"], ["透視図", TB("ico24_view_renderview_perspective"), "fn:tglPersp", "persp"]]],
        ["透明度", VW("ico16_view_transparency"), null, [["透明表示", TB("ico24_view_transparent_transparent"), "na"], ["不透明表示", TB("ico24_view_transparent_transparentoff"), "na"], ["全て透明表示", TB("ico24_view_transparent_transparentall"), "na"], ["全て不透明表示", TB("ico24_view_transparent_transparentalloff"), "na"]]],
        ["レンダリング\nオプション", VW("ico24_view_renderview_renderoption"), "na"]]],
      ["アクティブ", [
        ["アクティブ", TB("ico24_view_activities_active"), null, [["アクティブ", TB("ico24_view_activities_active"), "fn:actOn"], ["非アクティブ", TB("ico24_view_activities_inactive"), "fn:actOff"]]],
        ["全てアクティブ", TB("ico24_view_activities_activeall"), null, [["すべてアクティブ", TB("ico24_view_activities_activeall"), "fn:actAll"], ["アクティブ反転", TB("ico24_view_activities_inverseactive"), "fn:actInv"], ["属性別にアクティブ", TB("ico24_view_activities_activeidentity"), "fn:actAttr"], ["前のアクティブ状態", TB("ico24_view_activities_activeprevious"), "fn:actPrev"]]]]],
      ["選択", [
        ["選択", VW("ico24_view_select_select"), null, [["属性別選択", VW("ico24_view_select_identity"), "dlg:selAttr"], ["単一選択", TB("ico24_view_select_single"), "sm:single"], ["ウィンドウで選択", TB("ico24_view_select_window"), "sm:window"], ["ポリゴンで選択", TB("ico24_view_select_polygon"), "sm:polygon"],
          ["クロスラインで選択", VW("ico24_view_select_intersectline"), "sm:crossline"], ["平面で選択", VW("ico24_view_select_plane"), "dlg:selPlane"], ["ボリュームで選択", VW("ico24_view_select_volume"), "dlg:selVolume"], ["すべて選択", TB("ico24_view_select_selectall"), "click:btnSelAll"],
          ["前の選択", TB("ico24_view_select_selectprevious"), "click:btnSelPrev"], ["最新のエンティティを選択", VW("ico24_view_select_selectrecententites"), "click:btnSelRecent"]]],
        ["選択解除", VW("ico24_view_unselect_identity"), null, [["属性別選択", VW("ico24_view_unselect_identity"), "na"], ["ウィンドウで選択", TB("ico24_view_unselect_window"), "sm:window-"], ["ポリゴンで選択", TB("ico24_view_unselect_polygon"), "sm:polygon-"],
          ["クロスラインで選択", VW("ico24_view_unselect_intersectline"), "sm:crossline-"], ["平面で選択", VW("ico24_view_unselect_plane"), "na"], ["ボリュームで選択", VW("ico24_view_unselect_volume"), "na"], ["全選択解除", TB("ico24_view_unselect_selectall"), "click:btnSelNone"]]]]],
      ["グリッド/スナップ", [
        ["グリッド", TB("ico24_view_gridsnap_linegrid"), null, [["点グリッド", TB("ico24_view_gridsnap_pointgrid"), "fn:tglPGrid", "pgrid"], ["線グリッド", TB("ico24_view_gridsnap_linegrid"), "fn:tglLGrid", "lgrid"], ["グリッド定義", ST("ico24_structure_ucsplan_grids"), "dlg:grid"]]],
        ["スナップ", VW("ico24_view_gridsnap_snap"), null, [["点グリッドスナップ", TB("ico24_view_gridsnap_point"), "fn:snapGrid", "sgrid"], ["線グリッドスナップ", TB("ico24_view_gridsnap_line"), "fn:snapLine", "sline"], ["節点スナップ", TB("ico24_view_gridsnap_node"), "fn:snapNode", "snode"],
          ["要素スナップ", TB("ico24_view_gridsnap_element"), "fn:snapElem", "selem"], ["トレースライン", TB("ico24_view_gridsnap_free"), "na"], ["すべてスナップ", TB("ico24_view_gridsnap_all"), "fn:snapAll"], ["全スナップ解除", TB("ico24_view_gridsnap_free"), "fn:snapNone"]]]]],
      ["ウィンドウ", [
        ["ウィンドウ", TB("ico24_view_dynamicview_window"), null, [["新規 ウィンドウ", VW("ico24_view_window_newwindow"), "na"], ["閉じる", VW("ico24_view_window_close"), "na"], ["全て閉じる", VW("ico24_view_window_closeall"), "na"], ["次へ", VW("ico24_view_window_next"), "na"], ["前へ", VW("ico24_view_window_previous"), "na"]]],
        ["配置", VW("ico24_view_windowtile_cascade"), null, [["重ねて表示", VW("ico24_view_windowtile_cascade"), "na"], ["水平に並べて表示", VW("ico24_view_windowtile_tilehorizontally"), "na"], ["垂直に並べて表示", VW("ico24_view_windowtile_tilevertically"), "na"]]]]],
      ["座標系", [
        ["UCS/GCS", VW("ico24_view_gridsnap_ucsgcs"), null, [["UCS", VW("ico24_view_gridsnap_ucs"), "dlg:grid"], ["GCS", VW("ico24_view_gridsnap_gcs"), "fn:gcs"]]],
        ["UCS定義", VW("ico24__structure_ucsplan_ucs"), "dlg:grid"]]],
      ["寸法線", [["寸法線", VW("ico24_structure_ucsplan_dimension"), "na"]]],
      ["画面", [["全体画面", VW("ico24_tools_customize_fullscreen"), "fn:fullscreen"]]]] },
    { id: "struct", t: "構造", g: [
      ["基本設定", [["基本設定", ST("ico24_structure_type_structuretype"), "dlg:basic"]]],
      ["建物&層", [["制御データ", ST("ico24_structure_building_controldata"), "na"], ["層", ST("ico24_structure_building_story"), "dlg:story"], ["建物自動生成", ST("ico24_structure_building_buildinggeneration"), "na"], ["壁ID自動生成", ST("ico24_structure_building_autowallidgneration"), "na"]]],
      ["グループ", [
        ["グループ", ST("ico24_structure_group_structure"), null, [["節点/要素グループの定義", ST("ico24_structure_group_structure"), "dlg:group"], ["境界グループ定義", ST("ico24_structure_group_defineboundarygroup"), "na"], ["荷重グループ定義", ST("ico24_structure_group_defineloadgroup"), "na"],
          ["荷重領域グループの定義", ST("ico24_structure_group_defineloadingareagroup"), "na"], ["PC鋼材グループ定義", ST("ico24_structure_group_definetendongroup"), "na"]]],
        ["属性変更", ST("ico24_structure_change_changeboundarygroup"), null, [["境界グループの変更", ST("ico24_structure_change_changeboundarygroup"), "na"], ["荷重グループの変更", ST("ico24_structure_change_changeloadgroup"), "na"]]]]],
      ["モデルウィザード", [
        ["基本構造", ST("ico24_structure_wizard_basestructures"), null, [["梁", ST("ico24_structure_wizard_beam"), "na"], ["柱", ST("ico24_structure_wizard_column"), "na"], ["アーチ", ST("ico24_structure_wizard_arch"), "na"], ["骨組", ST("ico24_structure_wizard_frame"), "dlg:frameWiz"],
          ["トラス", ST("ico24_structure_wizard_truss"), "na"], ["板要素", ST("ico24_structure_wizard_plate"), "na"], ["シェル", ST("ico24_structure_wizard_shell"), "na"]]],
        ["鉄塔ウィザード", ST("ico24_structure_wizard_tower"), null, [["脚部ウィザード", ST("ico24_structure_wizard_towerleg"), "g"], ["塔体ウィザード", ST("ico24_structure_wizard_towerbody"), "g"], ["腕金ウィザード", ST("ico24_structure_wizard_towerarm"), "g"]]]]],
      ["トレース", [["CADトレースラインの生成", ST("ico24_structure_tracing_createtracing"), "na"], ["トレースファイル\n読み込み", ST("ico24_structure_tracing_tracingfileimport"), "dlg:dxf"]]]] },
    { id: "nodeelem", t: "節点/要素", g: [
      ["一般", [
        ["生成", NE("nodes_createelement"), null, [["節点生成", NE("nodes_createnodes"), "dlg:nodeAdd"], ["要素生成", NE("nodes_createelement"), "dlg:elemAdd"]]],
        ["コピー/移動", NE("elements_translate"), null, [["節点コピー/移動", NE("nodes_translate"), "dlg:nodeMove"], ["要素コピー/移動", NE("elements_translate"), "dlg:elemMove"]]],
        ["押し出し", NE("elements_extrude"), "dlg:extrude"],
        ["分割", NE("elements_divide"), null, [["節点分割", NE("nodes_divide"), "dlg:nodeDiv"], ["要素分割", NE("elements_divide"), "dlg:divide"]]],
        ["マージ", NE("elements_merge"), null, [["節点マージ", NE("nodes_merge"), "dlg:nodeMerge"], ["要素マージ", NE("elements_merge"), "dlg:elemMerge"]]],
        ["削除", NE("elements_delete"), null, [["節点削除", NE("nodes_delete"), "dlg:nodeDel"], ["要素削除", NE("elements_delete"), "dlg:elemDel"]]],
        ["回転", NE("elements_rotate"), null, [["節点回転", NE("nodes_rotate"), "dlg:nodeRot"], ["要素回転", NE("elements_rotate"), "dlg:elemRot"]]],
        ["ミラー", NE("elements_mirror"), null, [["節点ミラー", NE("nodes_mirror"), "dlg:nodeMir"], ["要素ミラー", NE("elements_mirror"), "dlg:elemMir"]]],
        ["開始番号", NE("nodes_startnodenumber"), null, [["節点の開始番号", NE("nodes_startnodenumber"), "dlg:renumber"], ["要素の開始番号", NE("elements_elementnumbering"), "dlg:renumber"], ["節点番号の並べ替え", NE("nodes_renumberrnodeid"), "na"],
          ["要素番号の並べ替え", NE("elements_renumberrnodeid"), "na"], ["節点番号の整列", NE("nodes_compactnodenumbers"), "dlg:renumber"], ["要素番号の整列", NE("elements_compactnodenumbers"), "dlg:renumber"]]]]],
      ["節点詳細", [
        ["節点の編集", NE("nodes_project"), null, [["投影", NE("nodes_project"), "na"], ["スケール", NE("nodes_scale"), "na"]]],
        ["節点座標系", RM + "NodeElement/ico24_boundary_etc_nodelocalaxis.svg", "na"],
        ["節点テーブル", NE("nodes_nodestable"), null, [["節点テーブル", NE("nodes_nodestable"), "tbl:ntable"], ["節点 詳細テーブル", RM + "NodeElement/ico24_query_detailtable_nodedetailtable.svg", "na"], ["節点座標系テーブル", RM + "Boundary/ico24_boundary_tables_nodelocalaxis.svg", "na"]]]]],
      ["要素詳細", [
        ["要素の編集", NE("elements_intersection"), null, [["交差点で要素分割", NE("elements_intersection"), "dlg:intersect"], ["壁開口部生成", NE("elements_wallopening"), "na"]]],
        ["応用機能", NE("elements_createlineelementsoncurve"), null, [["曲線上に線要素生成", NE("elements_createlineelementsoncurve"), "na"], ["平面要素から線要素生成", NE("elements_createconvertedlineelements"), "na"]]],
        ["データチェック", NE("elementdetail_checkstructure_gen"), null, [["重複要素", RM + "NodeElement/ico24__structure_change_checkduplicateelements.svg", "na"], ["自由辺表示", RM + "NodeElement/ico24__structure_change_displayfreeedge.svg", "na"],
          ["自由辺/面の表示", RM + "NodeElement/ico24__structure_change__displayfreeface.svg", "na"], ["要素座標軸チェック", RM + "NodeElement/ico24__structure_change_checkelementlocalaxis.svg", "tgl:chkAxes"]]],
        ["要素属性変更", NE("elements_changeparameter"), "dlg:elemMod"],
        ["要素テーブル", NE("element_elementtable"), null, [["要素テーブル", NE("element_elementtable"), "tbl:etable"], ["要素 詳細テーブル", RM + "NodeElement/ico24_query_detailtable_elementdetailtable.svg", "na"], ["要素自重 テーブル", RM + "NodeElement/ico24_query_detailtable_elementweighttable.svg", "na"]]]]],
      ["フラット/プレート構造", [["有効梁", NE("flatplatestructure_effectivebeam"), "na", ["dd"]], ["柱列帯", NE("flatplatestructure_columnstrip"), "na", ["dd"]], ["ドロップパネル", NE("flatplatestructure_droppanel"), "na", ["dd"]], ["柱頭", NE("flatplatestructure_columncapital"), "na", ["dd"]]]],
      ["メッシュ", [["メッシュ", RM + "NodeElement/ico24_mods_mesh_automesh.svg", "na", ["dd"]], ["領域", NE("mesh_definedomain"), "na", ["dd"]]]],
      ["照会", [["照会", RM + "NodeElement/ico24_query_query_dynamicquery.svg", "na", ["dd"]]]]] },
    { id: "prop", t: "材料/断面", g: [
      ["材料", [["材料", PR("ico24_properties_material_materialproperties"), "dlg:material"],
        ["時間依存性材料", PR("ico24_properties_timedependentmaterial_userdefine"), null, [["時間依存性材料（クリープ/乾燥収縮）関数", PR("ico24_properties_timedependentmaterial_userdefine"), "na"], ["時間依存性材料（クリープ/乾燥収縮）", PR("ico24_properties_timedependentmaterial_userdefine-1"), "na"], ["時間依存性材料（圧縮強度）", PR("ico24_properties_tdm_compstrength"), "na"]]],
        ["部材形状指数の変更", PR("ico24_properties_tables_changeelementdependentmaterialproperty"), "na"], ["時間依存性材料で連結", PR("ico24_properties_tdm_materiallink"), "na"], ["塑性材料", PR("ico24_properties_plastic_plasticmaterial"), "na"]]],
      ["断面", [["断面", PR("ico24_properties_section_sectionproperties"), "dlg:section"], ["厚さ", PR("ico24_properties_section_thickness"), "na"], ["テーパー断面\nグループ", PR("ico24_properties_section_taperedgroup"), "na"],
        ["増減係数", PR("ico24_properties_section_scalefactor"), null, [["断面性能の増減係数", PR("ico24_properties_section_scalefactor"), "na"], ["1D要素の剛性増減係数", PR("ico24_properties_section_elementstiffnessscalefactor"), "na"], ["壁要素の剛性増減係数", PR("ico24_properties_section_wallstiffnessscalefactor"), "na"], ["板要素の剛性増減係数", PR("ico24_properties_section_platestiffnessscalefactor"), "na"]]]]],
      ["非線形特性", [["時刻歴\n非線形特性制御", PR("ico24_properties_inelproperties_inelasticmaterial"), "na", ["dd"]], ["時刻歴\n非線形特性", PR("ico24_properties_inelproperties_inelastichinge"), "na", ["dd"]], ["ファイバー要素", PR("ico24_properties_inelasticproperties_fiberdivisionofsectionbeamcolumn"), "na", ["dd"]]]],
      ["減衰", [["グループ減衰", PR("ico24_properties_damping_groupdamping"), "na", ["dd"]]]],
      ["テーブル", [["プロパティテーブル", PR("ico24_properties_tables_propertytables"), null, [["材料テーブル", PR("ico24_properties_tables_material"), "dlg:material"], ["断面テーブル", PR("ico24_properties_tables_section"), "dlg:section"], ["厚さテーブル", PR("ico24_properties_section_thickness"), "na"],
        ["部材の形状指数の変更テーブル", PR("ico24_properties_tables_changeelementdependentmaterialproperty"), "na"], ["非線形特性テーブル", PR("ico24_properties_inelproperties_inelastichinge"), "na"], ["断面性能の増減係数テーブル", PR("ico24_properties_tables_sectionstiffnessscalefactortable"), "na"],
        ["1D要素の剛性増減係数テーブル", PR("ico24_properties_tables_elementstiffnessscalefactortable"), "na"], ["壁要素の剛性増減係数テーブル", PR("ico24_properties_tables_wallstiffnessscalefactortable"), "na"], ["板要素の剛性増減係数テーブル", PR("ico24_properties_tables_platestiffnessscalefactortable"), "na"]]]]]] },
    { id: "bndr", t: "境界条件", g: [
      ["支持", [["支持条件", BD("ico24_boundary_supports_definesupports"), "dlg:support"]]],
      ["バネ支持", [["節点バネ支持", BD("ico24_boundary_tables_pointspringsupports"), "dlg:spring"],
        ["汎用バネ支持", BD("ico24_boundary_springsupports_generalspringsupports"), null, [["汎用バネ支持タイプ(6×6)", BD("ico24_boundary_springsupports_definegeneralspringtype"), "na"], ["汎用バネ支持", BD("ico24_boundary_springsupports_generalspringsupports"), "na"]]],
        ["面分布バネ支持", BD("ico24_boundary_springsupports_surfacespring"), "na"]]],
      ["リンク", [["弾性連結要素", BD("ico24_boundary_link_elasticlink"), "na"], ["剛体連結", BD("ico24_boundary_link_rigidlink"), "dlg:rigid"], ["汎用リンク要素", BD("ico24_boundary_link_generallink"), "na", ["dd"]]]],
      ["端部結合", [["梁要素の\n端部結合条件", BD("ico24_boundary_releaseoffset_beamendrelease"), "dlg:release"], ["梁要素の\n端部剛域設定", BD("ico24_boundary_releaseoffset_beamendoffsets"), "dlg:offset"], ["板要素の\n端部結合条件", BD("ico24_boundary_releaseoffset_plateendrelease"), "na"]]],
      ["その他", [["カー変位の関数", BD("ico24_boundary_link_forces-deformationfunction"), "na"], ["杭のバネ支持", BD("ico24_boundary_springsupports_pilespringsupports"), "na"], ["免震制振装置", BD("ico24_boundary_link_seismiccontroldevicedbmanager"), "na", ["dd"]],
        ["線形拘束条件", BD("ico24_boundary_etc_linearconstraints"), "na"], ["剛域の考慮", BD("ico24_boundary_etc_panelzoneeffects"), "dlg:panelZone"], ["支持方向の定義", BD("ico24_boundary_etc_definelabeldir"), "na"],
        ["剛床解除", BD("ico24_boundary_misc_diaphragmdisconnect"), "na"], ["施工ステージの\n剛床グループ", BD("ico24_boundary_misc_storydiaphragmgroup"), "na"]]],
      ["テーブル", [["境界テーブル", BD("ico24_boundary_tables_boundarytables"), null, [["支持条件テーブル", BD("ico24_boundary_tables_supports"), "na"], ["節点バネ支持テーブル", BD("ico24_boundary_tables_pointspringsupports"), "na"], ["汎用バネ支持テーブル", BD("ico24_boundary_tables_generalspringsupports"), "na"],
        ["面分布バネ支持テーブル", BD("ico24_boundary_tables_surfacespring"), "na"], ["弾性連結要素テーブル", BD("ico24_boundary_tables_elasticlink"), "na"], ["汎用リンク要素テーブル", BD("ico24_boundary_tables_generallink"), "na"],
        ["汎用リンク要素のプロパティ変更テーブル", BD("ico24_boundary_tables_changegenerallinkproperties"), "na"], ["梁要素の端部結合条件テーブル", BD("ico24_boundary_tables_beamendrelease"), "na"], ["梁要素の端部剛域設定テーブル", BD("ico24_boundary_tables_beamendoffsets"), "dlg:offset"],
        ["板要素の端部結合条件テーブル", BD("ico24_boundary_tables_plateendrelease"), "na"], ["剛体連結テーブル", BD("ico24_boundary_tables_rigidlink"), "na"]]]]]] },
    { id: "load", t: "荷重", g: [
      ["荷重タイプ", [["静的荷重", LD("ico24_load_createloadcases_staticloadcases"), null, [["静的荷重", null, "fn:noop"], ["温度荷重", LD("ico24_load_loadtables_tempload"), "na"], ["プレストレス", LD("ico24_load_loadtables_prestressloads"), "na"], ["動的荷重", null, "na"],
        ["施工段階解析", null, "na"], ["水和熱解析", null, "na"], ["支点沈下", AN("ico24_analysis_analysiscontrol_settlement"), "na"], ["その他", null, "na"]], "big"]]],
      ["荷重ケース生成", [["静的荷重ケース", LD("ico24_load_createloadcases_staticloadcases"), "dlg:cases"], ["荷重組合せケース", LD("ico24_load_createloadcases_usingloadcombinations"), "na"]]],
      ["静的荷重", [["自重", LD("ico24_load_structureloadsmasses_selfweight"), "dlg:selfweight"], ["節点荷重", LD("ico24_load_structureloadsmasses_nodalloads"), "dlg:nodalLoad"],
        ["梁要素荷重", LD("ico24_load_loadtables_beamloads"), null, [["要素", LD("ico24_load_loadtables_beamloads"), "dlg:beamLoad"], ["連続", LD("ico24_load_beamload_line"), "na"], ["定型", LD("ico24_load_beamload_typical"), "na"]]],
        ["強制変位", LD("ico24_load_structureloadsmasses_specifieddispl."), "na"]]],
      ["質量", [["質量", LD("ico24_load_structureloadsmasses_nodalmasses"), null, [["節点質量", LD("ico24_load_structureloadsmasses_nodalmasses"), "dlg:nodalMass"], ["荷重を質量に変換", LD("ico24_load_structureloadsmasses_loadstomasses"), "dlg:loadMass"], ["剛床質量", LD("ico24_load_structureloadsmasses_floordiaphragmmasses"), "na"]]],
        ["物体力", LD("ico24_load_structureloadsmasses_nodalbodyforce"), "na"]]],
      ["水平荷重", [["風荷重", LD("ico24_load_lateral_windloads"), "na"],
        ["風圧", LD("ico24_load_lateral_windpressure"), null, [["速度圧", LD("ico24_load_lateral_windpressure_velocitypressure"), "na"], ["風圧関数", LD("ico24_load_lateral_windpressure_functionwindpressure"), "na"], ["領域風圧", LD("ico24_load_lateral_windpressure_areawindpressure"), "na"],
          ["梁風圧", LD("ico24_load_lateral_windpressure_beamwindpressure"), "na"], ["節点風圧", LD("ico24_load_lateral_windpressure_nodalwindpressure"), "na"], ["風圧係数", LD("ico24_load_lateral_windpressure_functionwindpressure"), "na"]]],
        ["静的地震荷重", LD("ico24_load_lateral_seismicloads"), "na"], ["土圧", LD("ico24_load_lateral_earthpressure_staticearthpressure"), "na", ["dd"]]]],
      ["圧力荷重", [["圧力荷重", LD("ico24_load_loadtables_areapressureloads"), null, [["圧力荷重タイプの定義", LD("ico24_load_pressureload_definepressureloadtype"), "na"], ["圧力荷重", LD("ico24_load_loadtables_areapressureloads"), "na"], ["領域圧力荷重", LD("ico24_load_loadtables_areapressureloads"), "na"]]],
        ["静水圧", LD("ico24_load_pressureload_hydrostaticpressure"), "na"], ["平面荷重の指定", LD("ico24_load_pressureload_assignplaneloads"), "na", ["dd"]]]],
      ["応用", [["床荷重の指定", LD("ico24_load_initialforcesetc_assignfloorloads"), null, [["床荷重タイプの設定", LD("ico24_load_initialforcesetc_definefloorloadtype"), "dlg:floorType"], ["床荷重の指定", LD("ico24_load_initialforcesetc_assignfloorloads"), "dlg:floorLoad"]]],
        ["仕上荷重", LD("ico24_load_initialforcesetc_finishingmaterialloads"), "na"], ["荷重領域\nグループの登録", LD("ico24_load_Initialforcesetc_loadingareaplane"), "na"]]],
      ["荷重テーブル", [["静的荷重", LD("ico24_load_loadtables_nodalloads"), null, [["物体力", LD("ico24_load_loadtables_nodalbodyforce"), "na"], "-", ["節点質量", LD("ico24_load_loadtables_nodalmasses"), "tbl:loads"], ["節点荷重", LD("ico24_load_loadtables_nodalloads"), "tbl:loads"],
          ["強制変位", LD("ico24_load_loadtables_specifieddisplacements"), "na"], "-", ["梁要素荷重", LD("ico24_load_loadtables_beamloads"), "tbl:loads"], ["床荷重タイプ", LD("ico24_load_loadtables_floorloadtype"), "dlg:floorType"], ["床荷重", LD("ico24_load_initialforcesetc_assignfloorloads"), "dlg:floorLoad"],
          ["仕上荷重", LD("ico24_load_initialforcesetc_finishingmaterialloads"), "na"], ["圧力荷重", LD("ico24_load_loadtables_areapressureloads"), "na"], ["領域圧力荷重", LD("ico24_load_loadtables_areapressureloads"), "na"], ["平面荷重", LD("ico24_load_loadtables_planeloads"), "na"], "-",
          ["領域風圧", LD("ico24_load_lateral_windpressure_areawindpressure"), "na"], ["梁風圧", LD("ico24_load_lateral_windpressure_beamwindpressure"), "na"], ["節点風圧", LD("ico24_load_lateral_windpressure_nodalwindpressure"), "na"], ["風圧係数", LD("ico24_load_lateral_windpressure_functionwindpressure"), "na"], "-",
          ["地震時土圧荷重", LD("ico24_load_loadtables_seismicearthpressure"), "g"], ["静的土圧荷重", LD("ico24_load_lateral_earthpressure_staticearthpressure"), "na"]]],
        ["集計テーブル", LD("ico24_query_massloadtable_loadsummarytable"), null, [["質量サマリー", LD("ico24_query_massloadtable_masssummarytable"), "na"], ["荷重サマリー", LD("ico24_query_massloadtable_loadsummarytable"), "tbl:loads"], ["層自重 テーブル", LD("ico24_query_weightmassloadtable_storyweighttable"), "na"],
          ["層荷重 テーブル", LD("ico24_query_weightmassloadtable_storyloadtable"), "na"], ["層質量 テーブル", LD("ico24_query_weightmassloadtable_storymasstable"), "na"]]]]]] },
    { id: "anal", t: "解析", g: [
      ["解析制御", [["解析制御\nデータ", AN("ico24_analysis_maincontrol_maincontroldata"), "na"], ["P-デルタ解析", AN("ico24_analysis_analysiscontrol_pdelta"), "na"], ["座屈解析", AN("ico24_analysis_analysiscontrol_buckling"), "na"], ["固有値解析", AN("ico24_analysis_analysiscontrol_eigenvalue"), "dlg:eigenCtl"],
        ["水和熱解析", AN("ico24_analysis_analysiscontrol_heatofhydration"), "na"], ["支点沈下", AN("ico24_analysis_analysiscontrol_settlement"), "na"], ["非線形解析", AN("ico24_analysis_analysiscontrol_nonlinear"), "na"], ["施工段階解析", AN("ico24_analysis_analysiscontrol_constructionstage"), "na"],
        ["荷重ケース別の\n境界条件", AN("ico24_analysis_analysiscontrol_boundarychangeassignment"), "na"], ["設計解析制御", AN("ico24_analysis_analysiscontrol_designanalysiscontrol"), "na"]]],
      ["解析実行", [["解析実行", AN("ico24_analysis_perform_performanalysis"), "click:btnSolve"], ["オプション", AN("ico24_analysis_perform_option"), null, [["オプション", AN("ico24_analysis_perform_option"), "na"], ["連続解析", AN("ico24_analysis_perform_batchanalysis"), "na"]]],
        ["結果読み込み", AN("ico24_analysis_perform_importanalysisresult"), "na"]]]] },
    { id: "result", t: "結果", g: [
      ["結果タイプ", [["一般", RS("results_resultantforcediagram"), null, [["一般", null, "fn:noop"], ["時刻歴", RS("tables_timehistoryanalysis"), "na"], ["水和熱解析", RS("tables_heatofhydrationanalysis"), "na"]], "big"]]],
      ["荷重組合せ", [["荷重組合せ", RS("combination_loadcombination"), "dlg:combo"]]],
      ["結果表示", [
        ["反力", RS("results_reactions"), null, [["反力/モーメント", RS("results_reactionforcesmoments"), "dlg:rReact"], ["反力/モーメントの照会", RS("results_searchreactionforcesmoments"), "na"], ["接地圧", RS("results_soilpressure"), "na"]]],
        ["変形", RS("results_deformations"), null, [["変形図", RS("results_deformedshape"), "dlg:rDeform"], ["変位等高線", RS("results_displacementcontour"), "dlg:rContour"], ["変位の照会", RS("results_searchdisplacements"), "na"]]],
        ["断面力", RS("results_forces"), null, [["トラス要素の断面力", RS("results_trussforces"), "dlg:rForce"], ["梁要素の断面力", RS("results_beamforcesmoments"), "dlg:rForce"], ["梁要素の断面力図", RS("results_beamdiagrams"), "dlg:rForce"],
          ["板要素の断面力", RS("results_plateforcesmoments"), "na"], ["板切断線図", RS("results_platecuttinglinediagram"), "na"], ["壁要素の断面力", RS("results_wallforcesmoments"), "na"], ["壁要素の断面力図", RS("results_walldiagrams"), "na"], ["部材断面力図", RS("results_memberdiagrams"), "na"]]],
        ["応力度", RS("results_stresses"), null, [["トラス要素の応力度", RS("results_trussstresses"), "dlg:rStress"], ["梁要素の応力度", RS("results_beamstresses"), "dlg:rStress"], ["梁要素の応力度図", RS("results_beamstressesdiagram"), "dlg:rStress"],
          ["梁要素の等価応力度", RS("results_beamstresses(equivalent)"), "na"], ["梁要素の等価応力度図", RS("results_beamstressesdiagram"), "na"], ["平面応力/板要素の応力度", RS("results_planestressplatestresses"), "na"], ["平面ひずみ要素の応力度", RS("results_planestrainstresses"), "na"],
          ["軸対称要素の応力度", RS("results_axisymmetricstresses"), "na"], ["ソリッド要素の応力度", RS("results_solidstresses"), "na"]]],
        ["分布図表示", RS("results_diagram"), null, [["分布図グループの定義", RS("results_definediagram"), "na"], ["分布図グループの表示", RS("results_plotdiagram"), "na"]]]]],
      ["詳細結果", [["任意方向の\n断面力の合計", RS("detail_localdirectionforcesum"), "g"], ["梁/要素", RS("detail_beamelement"), null, [["梁要素の詳細解析", RS("detail_beamdetailanalysis"), "na"], ["要素の詳細結果", RS("detail_elementdetailresult"), "na"]]],
        ["その他", RS("detail_displacementparticipationfactor"), null, [["変位寄与度", RS("detail_displacementparticipationfactor"), "na"], ["層せん断力分担率", RS("misc_storyshearforceratio"), "na"], ["未知荷重係数", RS("misc_unknownloadfactor"), "na"]]]]],
      ["ダイナミック", [["モード形状", RS("modeshape_modeshapes"), null, [["固有モード形状", RS("modeshape_vibrationmodeshapes"), "dlg:rMode"], ["座屈モード形状", RS("modeshape_bucklingmodeshapes"), "na"]]],
        ["モード減衰比", RS("modeshape_modaldampingratio"), "g"], ["応答スペクトル\n節点結果", RS("modeshape_nodalresultsofrs"), "g"]]],
      ["施工段階/非線形", [["柱の軸縮小\n<施工段階解析>", RS("misc_columnshorteninggraphforcs"), "g"], ["ステージ・ステップの\n履歴グラフ", RS("timehistory_stagestepgraph"), "g"], ["PC鋼材の\n張力損失グラフ", RS("bridge_tendonlossgraph"), "g"], ["ひずみ", RS("results_strain"), "na", ["dd"]]]],
      ["テキスト", [["テキスト\n出力", RS("text_textoutput"), "g"]]],
      ["テーブル", [["結果テーブル", RS("tables_resultstables"), null, [["反力", RS("tables_reaction"), "tbl:react"], ["変位", RS("tables_displacements"), "tbl:disp"], ["トラス要素", RS("tables_truss"), "tbl:force"], ["ケーブル", RS("tables_cable"), "na"],
          ["梁要素", RS("tables_beam"), "tbl:force"], ["板要素", RS("tables_plate"), "na"], ["平面応力要素", RS("tables_planestress"), "na"], ["平面ひずみ要素", RS("tables_planestrain"), "na"], ["軸対称要素", RS("tables_axisymmetric"), "na"], ["ソリッド要素", RS("tables_solid"), "na"],
          ["壁要素", RS("tables_wall"), "na"], ["弾性連結要素", RS("tables_elasticlink"), "na"], ["汎用リンク要素", RS("tables_generallink"), "na"], ["固有モード形状", RS("tables_vibrationmodeshape"), "tbl:modes"], ["モード形状の異常チェック", RS("tables_vibrationmodeshape"), "na"],
          ["座屈モード形状", RS("tables_bucklingmodeshape"), "na"], ["応答スペクトル荷重ケース別節点結果", RS("tables_nodalresultsofrs"), "na"], ["PC鋼材", RS("tables_tendon"), "na"], ["施工段階の合成断面", RS("tables_compositesectionforcs"), "na"], ["変位寄与度", RS("detail_displacementparticipationfactor"), "na"],
          ["初期断面力", RS("tables_initialelementforce"), "na"], ["不整", RS("tables_imperfection"), "na"]]],
        ["層テーブル", RS("tables_story"), "na", ["dd"]]]]] },
    { id: "pushover", t: "増分解析", g: [
      ["全体制御", [["全体制御", PO("control_globalcontrol"), "na", ["dd"]]]], ["荷重ケース", [["荷重ケース", PO("loadcase_loadcase"), "na", ["dd"]]]],
      ["材料/断面", [["ヒンジプロパティ", PO("properties_hingeproperties"), "na", ["dd"]]]], ["解析実行", [["解析実行", PO("performanalysis_performanalysis"), "na", ["dd"]]]],
      ["静的増分結果", [["解析結果グラフ", PO("pushoverresults_pushovercurve"), "g"], ["ヒンジ状態結果", PO("pushoverresults_hingestatusresult"), "g"], ["増分解析グラフ", PO("pushoverresults_pushovergraph"), "na", ["dd"]], ["ファイバー断面の\n解析結果", PO("pushoverresults_pushoverresultoffibersection"), "g"]]],
      ["分布図表示", [["反力", PO("pushoverresults_reactionforcesmoments"), "na", ["dd"]], ["変形", PO("pushoverresults_deformations"), "na", ["dd"]], ["断面力", PO("pushoverresults_forces"), "na", ["dd"]], ["応力度", PO("pushoverresults_stresses"), "na", ["dd"]]]],
      ["テーブル", [["ヒンジプロパティ", PO("pushovertables_pushoverhingeproperties"), "na"], ["ヒンジ", PO("pushovertables_pushoverhinge"), "na"], ["結果テーブル", PO("pushovertables_pushoverhingeresult"), "na", ["dd"]]]],
      ["テキスト", [["テキスト\n出力", RS("text_textoutput"), "g"]]]] },
    { id: "design", t: "設計", g: [
      ["設計タイプ", [["鉄骨設計", RM + "MODSDesign/ico24_mods_design_dropmenu1_steeldesign.svg", "na", ["dd"], "big"]]],
      ["設計規準", [["__code__", null, "na"]]],
      ["設計情報データ", [["設計規準\nオプション", RM + "MODSDesign/ico24_design_designinputdata_designcodeoption.svg", "na"], ["設計パラメータ", RM + "MODSDesign/ico24_mods_design_dropmenu1_steeldesignparameter.svg", "na", ["dd"]], ["鉄骨材料の修正", RM + "MODSDesign/ico24_mods_design_dropmenu1_modifysteelmaterial.svg", "na"]]],
      ["テーブル", [["設計パラメータ\nテーブル", RM + "MODSDesign/ico24_mods_design_dropmenu1_steeldesignparametertables.svg", "na", ["dd"]]]],
      ["解析実行", [["鉄骨部材検定", RM + "MODSDesign/ico24_mods_design_dropmenu1_steelcodecheck.svg", "g"], ["鉄骨最適設計", RM + "MODSDesign/ico24_mods_design_dropmenu1_steeloptimaldesign.svg", "na", ["dd"]]]],
      ["設計断面", [["設計用\n断面修正", RM + "MODSDesign/ico24_mods_design_dropmenu1_steelgeneralsectionfordesign.svg", "na"]]],
      ["結果", [["鉄骨部材\n設計結果", RM + "MODSDesign/ico24_mods_design_dropmenu1_steeldesignresult.svg", "g"], ["鉄骨部材\n設計断面力", RM + "MODSDesign/ico24_design_forcesproperties_steelmemberdesignforces.svg", "g"], ["強柱-弱梁\n耐力比", RM + "MODSDesign/ico24_design_design_dropmenu2_strongcolumnweakbeamratio.svg", "g"]]],
      ["バッチ処理", [["一括設計", RM + "MODSDesign/ico24_mods_design_dropmenu1_performsteeldesign.svg", "na"]]]] },
    { id: "query", t: "照会", g: [
      ["照会", [["節点照会", RM + "NodeElement/ico24_query_query_querynodes.svg", "fn:queryNode"], ["要素照会", RM + "NodeElement/ico24_query_query_queryelements.svg", "fn:queryElem"]]],
      ["詳細テーブル", [["節点\n詳細テーブル", RM + "NodeElement/ico24_query_detailtable_nodedetailtable.svg", "tbl:ntable"], ["要素\n詳細テーブル", RM + "NodeElement/ico24_query_detailtable_elementdetailtable.svg", "tbl:etable"], ["設計パラメータ\n詳細テーブル", RM + "MODSDesign/ico24_query_detailtable_designparameterdetailtable.svg", "na"]]],
      ["質量/荷重テーブル", [["層自重\nテーブル", LD("ico24_query_weightmassloadtable_storyweighttable"), "na"], ["層荷重\nテーブル", LD("ico24_query_weightmassloadtable_storyloadtable"), "na"], ["層質量\nテーブル", LD("ico24_query_weightmassloadtable_storymasstable"), "na"],
        ["要素自重\nテーブル", RM + "NodeElement/ico24_query_detailtable_elementweighttable.svg", "na"], ["質量サマリー", LD("ico24_query_massloadtable_masssummarytable"), "na"], ["荷重サマリー", LD("ico24_query_massloadtable_loadsummarytable"), "tbl:loads"]]],
      ["施工ステージ別の グループ活性化状態", [["施工ステージ別の\nグループ活性化状態", LD("ico24_query_groupactivationofcs_groupactivationofcs"), "g"]]],
      ["集計", [["資材数量集計", QY("ico24_tools_generator_billofmaterial"), "na"]]]] },
    { id: "apps", t: "Apps", g: [
      ["MGTX", [["MGTXコマンド\nウィンドウ", AP("ico24_tools_commandshell_mctcommandshell"), "na"]]],
      ["応用機能", [["断面性能計算\n(SPC)", AP("ico24_tools_generator_sectionalpropertycalculator"), "na"], ["サイト応答解析", AP("ico24_tools_generator_SiteResponseAnalysis"), "na"], ["地震波の補正", AP("ico24_tools_generator_earthquakescalling"), "na"],
        ["データジェネレーター", AP("ico24_tools_generator_datagenerator"), "na", ["dd"]], ["報告書作成", AP("ico24_tools_dynamicreport_dynamicreportgenerator"), "na", ["dd"]], ["Metaファイルを\nDXFに変換", AP("ico24_tools_generator_convertmetafilestodxffiles"), "na"]]],
      ["エディタ", [["テキスト\nエディタ", AP("ico24_tools_editor_texteditor"), "na"], ["グラフィック\nエディタ", AP("ico24_tools_editor_graphiceditor"), "na"]]],
      ["カスタマイズ", [["カスタマイズ", PJ("ico24_tools_customize_customize2"), null, [["ツリーメニュー", AP("ico24_tools_customize_treemenu"), "fn:tglTreeL", "tml"], ["ツリーメニュー 2", AP("ico24_tools_customize_treemenu2"), "fn:tglTreeR", "tmr"],
          ["メッセージウィンドウ", AP("ico24_tools_customize_messagewindow"), "fn:tglMsgWin", "msgw"], ["全体画面", AP("ico24_tools_customize_fullscreen"), "fn:fullscreen"]]]]],
      ["API", [["API\n設定", AP("ico24_apps_api_apisettings"), "dlg:aiApi"], ["接続", AP("ico24_apps_api_connect"), "dlg:gennxLink"], ["Plug-in", AP("ico24_apps_plugin_plugin"), "na"]]],
      ["BIM", [["eGEN連動", AP("ico24_apps_eGen"), "na"]]]] },
  ];
  window.GX_TABS = TABS;

  // ---- 古いリボン・メニュータブを隠して残す（id を他のファイルが使う） ----
  const legacy = document.createElement("div"); legacy.id = "legacyUi"; legacy.style.display = "none";
  document.body.appendChild(legacy);
  const oldRib = document.getElementById("ribbon"), oldBar = document.getElementById("menubar");
  while (oldRib.firstChild) legacy.appendChild(oldRib.firstChild);
  while (oldBar.firstChild) legacy.appendChild(oldBar.firstChild);

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // ブラウザ版・Gen NX が無い PC は自作の線画（gennx_ui.js の gxDrawIcons が描く）
  const img = (p, lab) => (p && !window.TECSA_WEB) ? `<img class="gi" src="/gxicon/${encodeURI(p).replace(/#/g, "%23")}" alt="" draggable="false" data-l="${esc(String(lab || "").replace(/\n/g, ""))}">`
    : `<span class="gi wic" data-l="${esc(String(lab || "").replace(/\n/g, ""))}"></span>`;
  const isG = a => a === "g";

  // メニュータブ（≡▾ ＋ タブ）
  oldBar.innerHTML = `<button class="gham" id="gHam" title="ファイル">≡<span class="car">▾</span></button>`
    + TABS.map(t => `<button class="gtab${t.id === "nodeelem" ? " sel" : ""}" data-gt="${t.id}">${esc(t.t)}</button>`).join("")
    + `<span class="gfill"></span><span class="gcap"><span title="検索">⌕</span><span title="ヘルプ">?</span></span>`;
  // リボン
  let h = `<div class="gside" title="リボンの表示">↓<br>▭<br>↑</div>`;
  for (const t of TABS) {
    h += `<div class="gpanel${t.id === "nodeelem" ? " show" : ""}" data-gt="${t.id}">`;
    for (const [gl, btns] of t.g) {
      h += `<div class="ggroup"><div class="gitems">`;
      for (const b of btns) {
        const [lab, ic, act, dd, flag] = b;
        if (lab === "__code__") { h += `<div class="gcode"><div class="gcl">鉄骨設計</div><select disabled><option>AIJ-ASD02</option></select></div>`; continue; }
        const hasDD = Array.isArray(dd);
        const big = flag === "big" || (dd === null && b[4] === "big") || b[3] === "big" || b[4] === "big";
        const lines = esc(lab).split("\n");
        const ddHtml = hasDD && dd[0] !== "dd" ? `<div class="gdd">${dd.map(it => it === "-" ? `<hr>` :
          `<button class="gdi${isG(it[2]) ? " dis" : ""}" data-a="${esc(it[2])}" data-l="${esc(it[0])}"${it[3] ? ` data-st="${it[3]}"` : ""}>${img(it[1], it[0])}<span>${esc(it[0])}</span></button>`).join("")}</div>` : "";
        h += `<div class="gbw${hasDD ? " hasdd" : ""}"><button class="gb${big ? " big" : ""}${isG(act) ? " dis" : ""}" data-a="${esc(act || "dd")}" data-l="${esc(lab.replace(/\n/g, ""))}">${img(ic, lab)}`
          + `<span class="gl">${lines.join("<br>")}</span>${hasDD ? `<span class="gar">⌄</span>` : ""}</button>${ddHtml}</div>`;
      }
      h += `</div><div class="glabel">${esc(gl)}</div></div>`;
    }
    h += `</div>`;
  }
  oldRib.innerHTML = h;

  // クイックアクセスツールバー（Gen NX のリボン下の 1 段。並びは Gen NX の UIA 名どおり）
  const Q = [["新規プロジェクト", MN("ico24_burger_newproject"), "dlg:fileNew"], ["プロジェクトを開く", MN("ico24_burger_openproject"), "dlg:fileOpen"], ["保存", MN("ico24_burger_save"), "fn:save"], "|",
    ["元に戻す", TB("ico24_toolbar_undoredo_undo"), "fn:undo"], ["やり直し", TB("ico24_toolbar_undoredo_redo"), "fn:redo"], ["作業ツリーの切り替え", TB("ico24_toolbar_selection_toggleworktreeandpreviousdialog"), "fn:toggleWork"], "|",
    ["単一選択", TB("ico24_view_select_single"), "sm:single"], ["ウィンドウで選択", TB("ico24_view_select_window"), "sm:window"], ["ポリゴンで選択", TB("ico24_view_select_polygon"), "sm:polygon"], ["すべて選択", TB("ico24_view_select_selectall"), "click:btnSelAll"],
    ["前の選択", TB("ico24_view_select_selectprevious"), "click:btnSelPrev"], ["最新のエンティティを選択", TB("ico24_view_select_selectrecententites"), "click:btnSelRecent"], ["ウィンドウで選択解除", TB("ico24_view_unselect_window"), "sm:window-"],
    ["ポリゴンで選択解除", TB("ico24_view_unselect_polygon"), "sm:polygon-"], ["全選択解除", TB("ico24_view_unselect_selectall"), "click:btnSelNone"], "|",
    ["節点の属性別選択", TB("ico24_toolbar_selection_thenumberofselectednode"), "dlg:selAttr"], "#qN", ["要素の属性別選択", TB("ico24_toolbar_selection_thenumberofselectedelement"), "dlg:selAttr"], "#qE", "|",
    ["アクティブ", TB("ico24_view_activities_active"), "fn:actOn"], ["非アクティブ", TB("ico24_view_activities_inactive"), "fn:actOff"], ["アクティブ反転", TB("ico24_view_activities_inverseactive"), "fn:actInv"], ["すべてアクティブ", TB("ico24_view_activities_activeall"), "fn:actAll"],
    ["属性別にアクティブ", TB("ico24_view_activities_activeidentity"), "fn:actAttr"], ["前のアクティブ状態", TB("ico24_view_activities_activeprevious"), "fn:actPrev"], "|",
    ["要素縮小表示", TB("ico24_view_renderview_shrink"), "fn:tglShrink", "shrink"], ["透視図", TB("ico24_view_renderview_perspective"), "fn:tglPersp", "persp"], ["隠線除去表示", TB("ico24_view_renderview_hidden"), "fn:tglHidden", "hidden"],
    ["ディスプレイ", TB("ico24_view_display_display"), "dlg:display"], ["ディスプレイ・オプション", TB("ico24_view_display_displayoption"), "dlg:display"], ["節点表示", TB("ico24_toolbar_displaynode"), "fn:tglNodes", "nodes"],
    ["節点番号", TB("ico24_toolbar_selection_displaynodenumbers"), "tgl:chkNodeIds", "nid"], ["要素番号", TB("ico24_toolbar_selection_displayelementnumbers"), "tgl:chkElemIds", "eid"], ["要素座標軸", VW("ico24_view_display_element_localaxis"), "tgl:chkAxes", "axes"],
    ["層番号の表示", TB("ico24_toolbar_displaystorynumber"), "na"], "|",
    ["解析実行", AN("ico24_analysis_perform_performanalysis"), "click:btnSolve"], ["モデル作成モード", TB("ico24_toolbar_chagemode_preprocessingmode"), "fn:preMode"], ["結果表示モード", TB("ico24_toolbar_chagemode_post-processingmode"), "fn:postMode"], "|",
    ["ズームフィット", TB("ico24_view_dynamicview_fit"), "v:fit"], ["ズームウィンドウ", TB("ico24_view_dynamicview_window"), "na"], ["再描画", TB("ico24_view_dynamicview_redraw"), "fn:redraw"], ["初期画面", TB("ico24_view_dynamicview_initialview"), "v:fit"],
    ["アイソメ図", TB("ico24_view_dynamicview_iso"), "v:iso"], ["上部", TB("ico24_view_dynamicview_top+z"), "v:top"], ["右側", TB("ico24_view_dynamicview_right+x"), "v:right"], ["正面", TB("ico24_view_dynamicview_front-y"), "v:front"]];
  const qb = document.createElement("div"); qb.id = "qbar";
  qb.innerHTML = Q.map(q => q === "|" ? `<span class="qsep"></span>` : q === "#qN" ? `<input id="qN" class="qcombo" title="選択された節点の数（番号を入れると選択: 例 1to10 15）" placeholder="">`
    : q === "#qE" ? `<input id="qE" class="qcombo" title="選択された要素の数（番号を入れると選択）" placeholder="">`
      : `<button class="qb" data-a="${esc(q[2])}" data-l="${esc(q[0])}"${q[3] ? ` data-st="${q[3]}"` : ""} title="${esc(q[0])}">${img(q[1], q[0])}</button>`).join("");
  oldRib.after(qb);

  // ---- 画像が無い（Gen NX が入っていない）ときは自作の線画 ----
  document.addEventListener("error", e => { const t = e.target; if (t.tagName !== "IMG" || !t.classList.contains("gi") || t.dataset.fb) return;
    if (!t.dataset.retry) { t.dataset.retry = 1; const s = t.getAttribute("src"); setTimeout(() => { t.src = s + (s.includes("?") ? "&" : "?") + "r=1"; }, 600); return; }   // 一瞬の失敗は読み直す
    const sp = document.createElement("span"); sp.className = "gi wic"; sp.dataset.l = t.dataset.l || ""; t.replaceWith(sp);
    if (window.gxDrawIcons) window.gxDrawIcons(); }, true);
})();
