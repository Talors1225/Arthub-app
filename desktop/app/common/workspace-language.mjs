const languages = ['zh-CN', 'en', 'ja'];
const labels = new Map([
  ['游戏立绘库', ['Artwork library', '立ち絵ライブラリ']],
  ['6 款游戏', ['6 games', '6 タイトル']],
  ['选择游戏', ['Choose a game', 'ゲームを選択']],
  ['切换游戏', ['Switch game', 'ゲームを切り替え']],
  ['大厅立绘、战斗姿态与爆裂演出', ['Lobby art, combat poses, and Burst scenes', 'ロビー立ち絵・戦闘ポーズ・バースト演出']],
  ['动态立绘、双形态与触摸互动', ['Animated art, dual forms, and touch interactions', '動く立ち絵・形態切替・タッチ操作']],
  ['角色演出、剧情 CG 与互动立绘', ['Character scenes, story CG, and interactive art', 'キャラクター演出・ストーリーCG・インタラクティブ立ち絵']],
  ['动态皮肤、技能与台词', ['Animated outfits, skills, and voice lines', '動く衣装・スキル・ボイス']],
  ['角色立绘、双人与多图层表现', ['Character art, duos, and layered scenes', '立ち絵・ペア・多層演出']],
  ['本地导入', ['Import', '読み込み']],
  ['导入本地立绘', ['Import local artwork', 'ローカル立ち絵を読み込む']],
  ['打开文件夹或压缩包，预览 Spine 与 Live2D 模型', ['Open a folder or ZIP to preview Spine and Live2D models', 'フォルダーやZIPを開いてSpine・Live2Dをプレビュー']],
  ['选择文件', ['Choose files', 'ファイルを選択']],
  ['设置', ['Settings', '設定']],
  ['网站设置', ['Settings', 'サイト設定']],
  ['关闭设置', ['Close settings', '設定を閉じる']],
  ['查看器功能', ['Viewer tools', 'ビューア機能']],
  ['编辑', ['Edit', '編集']],
  ['界面与浏览', ['Interface & browsing', '表示と閲覧']],
  ['极简模式', ['Minimal mode', 'ミニマルモード']],
  ['隐藏导出、部件等低频工具', ['Hide export, parts, and secondary tools', '書き出しやパーツなど低頻度ツールを非表示']],
  ['主题外观', ['Appearance', '外観テーマ']],
  ['跟随系统', ['Follow system', 'システムに従う']],
  ['跟随系统（当前深色）', ['System (Dark)', 'システム連動（ダーク）']],
  ['跟随系统（当前浅色）', ['System (Light)', 'システム連動（ライト）']],
  ['固定日间浅色', ['Always light', 'ライト固定']],
  ['固定夜间深色', ['Always dark', 'ダーク固定']],
  ['系统', ['System', '自動']],
  ['日间', ['Light', 'ライト']],
  ['夜间', ['Dark', 'ダーク']],
  ['界面强调色', ['Accent color', 'アクセントカラー']],
  ['琥珀金', ['Amber', 'アンバー']],
  ['晴空蓝', ['Sky blue', 'スカイブルー']],
  ['青碧绿', ['Teal', 'ティール']],
  ['绯樱粉', ['Rose', 'ローズ']],
  ['素银灰', ['Silver', 'シルバー']],
  ['界面语言', ['Language', '表示言語']],
  ['打开资源库时', ['On library entry', 'ライブラリを開くとき']],
  ['播放第一项', ['Play first item', '最初の作品を再生']],
  ['浏览资源目录', ['Show catalog', '一覧を表示']],
  ['打开立绘时', ['On opening artwork', '作品を開くとき']],
  ['收起面板', ['Hide tools', 'パネルを閉じる']],
  ['展开播放面板', ['Show playback', '再生パネルを表示']],
  ['进入游戏时', ['On game entry', 'ゲームを開くとき']],
  ['播放默认立绘', ['Play default artwork', '既定の立ち絵を再生']],
  ['浏览资源', ['Browse resources', '素材を見る']],
  ['进入舞台面板', ['Stage panel on entry', '表示時のパネル']],
  ['默认收起', ['Collapsed', '既定で折りたたむ']],
  ['自动展开播放', ['Open playback', '再生パネルを開く']],
  ['资源浏览方式', ['Resource view', '素材の表示形式']],
  ['侧栏目录', ['Sidebar catalog', 'サイドバー']],
  ['目录显示', ['Sidebar display', '一覧の表示']],
  ['侧栏列表', ['Sidebar list', 'サイドバーの一覧']],
  ['侧栏缩略图', ['Sidebar thumbnails', 'サイドバーの画像']],
  ['全页缩略图', ['Full-page gallery', '全画面ギャラリー']],
  ['切换到缩略图', ['Switch to thumbnails', 'サムネイルに切り替え']],
  ['切换到列表', ['Switch to list', 'リストに切り替え']],
  ['舞台与播放', ['Stage & playback', 'ステージと再生']],
  ['默认画面取景', ['Default framing', '既定の構図']],
  ['智能适配', ['Smart fit', '自動フィット']],
  ['默认播放倍速', ['Default speed', '既定の再生速度']],
  ['默认循环播放', ['Loop by default', '既定でループ再生']],
  ['全站静音', ['Mute all audio', '全体をミュート']],
  ['已静音', ['Muted', 'ミュート中']],
  ['全站音量', ['Master volume', '全体音量']],
  ['功能面板毛玻璃', ['Frosted tool panels', 'ツールパネルのぼかし']],
  ['关闭后使用纯色背景', ['Turn off for solid panels', 'オフで単色の背景に切り替え']],
  ['高清', ['High', '高画質']],
  ['原图 / 超清', ['Original / Ultra', '原寸 / 超高画質']],
  ['PNG 长边 1024 px · 视频 30 帧/秒', ['PNG 1024 px long edge · Video 30 fps', 'PNG 長辺 1024 px · 動画 30 fps']],
  ['PNG 长边最多 4096 px · 视频 60 帧/秒', ['PNG up to 4096 px · Video 60 fps', 'PNG 長辺最大 4096 px · 動画 60 fps']],
  ['PNG 原始尺寸 · 视频长边最多 3840 px', ['Original PNG · Video up to 3840 px', 'PNG 原寸 · 動画の長辺最大 3840 px']],
  ['导出默认', ['Export defaults', '書き出し既定']],
  ['默认导出画质', ['Default export quality', '既定の書き出し画質']],
  ['无损 / 超清', ['Lossless / Ultra', '可逆 / 最高画質']],
  ['PNG 默认透明背景', ['Transparent PNG by default', 'PNG は既定で背景透過']],
  ['数据与帮助', ['Data & help', 'データとヘルプ']],
  ['导出备份', ['Export backup', 'バックアップ出力']],
  ['导入备份', ['Import backup', 'バックアップ読込']],
  ['快捷键速查', ['Keyboard shortcuts', 'ショートカット一覧']],
  ['姿势编辑', ['Pose editor', 'ポーズ編集']],
  ['声音设置', ['Audio settings', '音声設定']],
  ['调试视图', ['Debug overlay', 'デバッグ表示']],
  ['导出静图、视频或 GIF', ['Export image, video, or GIF', '画像・動画・GIF を書き出す']],
  ['资源卡密度', ['Card density', 'カードの密度']],
  ['标准', ['Standard', '標準']],
  ['紧凑', ['Compact', 'コンパクト']],
  ['宽松', ['Spacious', 'ゆったり']],
  ['默认舞台背景', ['Default background', '既定の背景']],
  ['沿用当前游戏', ['Game default', 'ゲーム既定']],
  ['纯黑', ['Black', '黒']],
  ['石墨', ['Graphite', 'グラファイト']],
  ['浅灰', ['Light gray', 'ライトグレー']],
  ['透明棋盘', ['Checkerboard', '市松模様']],
  ['自选颜色', ['Custom color', 'カスタム色']],
  ['恢复默认', ['Restore defaults', '既定に戻す']],
  ['支持', ['Support', '支援']],
  ['支持 ArtHub', ['Support ArtHub', 'ArtHub を支援']],
  ['使用导引', ['Guide', '使い方ガイド']],
  ['导入资源', ['Import resources', '素材を読み込む']],
  ['选择 ZIP 或文件夹导入。资源会复制到应用内，原文件保留在手机上。', ['Select a ZIP or folder. The app copies its contents and keeps the original files on your phone.', 'ZIP またはフォルダーを選びます。ファイルはアプリ内にコピーされ、端末の元データは残ります。']],
  ['选择存放模型的文件夹。导入后，点资源库封面查看角色。', ['Choose your models folder, then click the library cover to browse the characters.', 'モデルのフォルダーを選び、ライブラリの表紙をクリックしてキャラクターを確認します。']],
  ['新建空资源库', ['Create an empty library', '空のライブラリを作成']],
  ['也可以先设置名称和封面，稍后再添加模型。', ['You can choose a name and cover now and add models later.', '名前と表紙を先に設定して、後からモデルを追加できます。']],
  ['整理资源库', ['Organize libraries', 'ライブラリを整理']],
  ['点「…」可新建或管理资源库，也能更改排序和切换视图。', ['Use “…” to create or manage libraries, change their order or switch views.', '「…」でライブラリの作成や管理、並び順や表示の変更ができます。']],
  ['界面与外观', ['Appearance', '外観']],
  ['点齿轮可切换主题、关闭面板毛玻璃或调整默认导出画质。', ['Use the gear to change the theme, turn off panel blur or set export quality.', '歯車からテーマ、パネルのぼかし、書き出し画質を変更できます。']],
  ['缩放与移动画面', ['Zoom and pan', 'ズームと移動']],
  ['双指缩放，单指拖动画面。打开「互动」后，点按圆点触发动作。', ['Pinch to zoom and drag to pan. In Interaction, tap a dot to play an action.', 'ピンチでズーム、ドラッグで移動します。インタラクションで丸い印をタップすると動作を再生します。']],
  ['滚轮缩放，拖动画面，按 F 适应窗口。打开「互动」后，点击圆点触发动作。', ['Scroll to zoom, drag to pan and press F to fit. In Interaction, click a dot to play an action.', 'ホイールでズーム、ドラッグで移動、F で画面に合わせます。インタラクションで丸い印をクリックすると動作を再生します。']],
  ['返回首页与切换角色', ['Home and characters', 'ホームとキャラクター選択']],
  ['点左上角的房子图标返回首页。点「目录」查看当前资源库中的其他角色。', ['Use the home icon to return to your libraries. Open the catalog to choose another character.', '左上の家のアイコンでホームに戻ります。一覧から他のキャラクターを選べます。']],
  ['播放与动作', ['Playback and actions', '再生とモーション']],
  ['在「播放」中选择动作，或暂停、循环播放。点倍速按钮可调速和逐帧查看。', ['Open Playback to select, pause or loop an action. Use the speed control to step through frames.', '再生パネルでモーションを選び、一時停止やループができます。速度ボタンでコマ送りできます。']],
  ['右侧功能面板', ['Right panel', '右側のパネル']],
  ['在工具栏选择部件、声音、画面或导出。再次点选当前工具即可收起面板。', ['Choose Parts, Sound, Picture or Export on the toolbar. Select the same tool again to close its panel.', 'ツールバーからパーツ、音声、画面、書き出しを選びます。もう一度押すとパネルが閉じます。']],
  ['回到首页，点右上角的齿轮。可切换主题、关闭面板毛玻璃或更改导出画质。', ['On the home screen, use the gear to change the theme, panel blur or export quality.', 'ホーム右上の歯車からテーマ、パネルのぼかし、書き出し画質を変更できます。']],
  ['打开「设置」可切换主题、关闭面板毛玻璃或更改导出画质。', ['Open Settings to change the theme, panel blur or export quality.', '設定でテーマ、パネルのぼかし、書き出し画質を変更できます。']],
  ['重新查看使用导引', ['Replay guide', 'ガイドをもう一度見る']],
  ['点击复制', ['Copy', 'コピー']],
  ['使用与免责声明', ['Usage & Disclaimer', '利用規約・免責事項']],
  ['已复制', ['Copied', 'コピーしました']],
  ['已选中，可手动复制', ['Selected. Copy using your browser menu.', '選択しました。メニューからコピーできます。']],
  ['点选画面中的部件，确认后隐藏。', ['Pick a part in the artwork, then confirm to hide it.', '画面でパーツを選び、確認して非表示にします。']],
  ['GitHub 源码', ['Source on GitHub', 'GitHub のソース']],
  ['返回首页', ['Back to home', 'ホームへ戻る']],
  ['目录', ['Catalog', '素材']],
  ['资源目录', ['Catalog', '素材一覧']],
  ['资源库', ['Library', 'ライブラリ']],
  ['当前游戏资源目录', ['Current game catalog', '現在のゲームの素材一覧']],
  ['收起', ['Hide', '閉じる']],
  ['关闭', ['Close', '閉じる']],
  ['其它', ['Other', 'その他']],
  ['下一动作', ['Next', '次へ']],
  ['动图', ['Motion', '動画']],
  ['分类', ['Filter', '分類']],
  ['按角色', ['By character', 'キャラ別']],
  ['按角色分组浏览目录', ['Browse catalog by character', 'キャラクター別に一覧表示']],
  ['搜索角色名…', ['Search character…', 'キャラクターを検索…']],
  ['← 角色', ['← Characters', '← キャラ一覧']],
  ['返回全部角色列表', ['Back to all characters', 'キャラクター一覧へ戻る']],
  ['拖动调整宽度，双击恢复默认', ['Drag to resize, double-click to reset', 'ドラッグで幅調整・ダブルクリックで初期化']],
  ['资源分类', ['Resource categories', '素材カテゴリ']],
  ['列表', ['List', '一覧']],
  ['缩略图', ['Thumbnails', 'サムネイル']],
  ['切换为列表', ['Switch to list', '一覧表示に切り替え']],
  ['切换为缩略图', ['Switch to grid', '画像表示に切り替え']],
  ['缩略图浏览', ['Browse thumbnails', 'サムネイルを見る']],
  ['展开资源目录', ['Open catalog', '素材一覧を開く']],
  ['收起资源目录', ['Hide catalog', '素材一覧を閉じる']],
  ['打开资源目录', ['Open catalog', '素材一覧を開く']],
  ['选择资源开始预览', ['Choose an item to preview', '素材を選んでプレビュー']],
  ['固定目录', ['Pin catalog', '素材一覧を固定']],
  ['取消固定目录', ['Unpin catalog', '素材一覧の固定を解除']],
  ['搜索名称或编号', ['Search name or ID', '名前・IDで検索']],
  ['名称或编号', ['Name or ID', '名前・ID']],
  ['搜索当前游戏中的资源', ['Search this game', 'このゲームで検索']],
  ['正在读取资源目录…', ['Loading catalog…', '素材一覧を読み込み中…']],
  ['目录仍在加载', ['Catalog is still loading', '素材一覧を読み込み中']],
  ['没有匹配的资源', ['No matches', '該当する素材がありません']],
  ['重试', ['Retry', '再試行']],
  ['全部', ['All', 'すべて']],
  ['收藏', ['Favorites', 'お気に入り']],
  ['已收藏', ['Saved', '登録済み']],
  ['取消收藏', ['Remove favorite', 'お気に入りを解除']],
  ['技能动画', ['Skill animations', 'スキル演出']],
  ['战斗', ['Combat', '戦闘']],
  ['立绘', ['Artwork', '立ち絵']],
  ['珍藏品壁纸', ['Collectible wallpapers', 'コレクション壁紙']],
  ['普通资源库', ['Main library', '通常の素材一覧']],
  ['互动立绘', ['Interactive artwork', 'インタラクティブ立ち絵']],
  ['可互动', ['Interactive', 'インタラクティブ']],
  ['初始立绘', ['Base artwork', '初期立ち絵']],
  ['觉醒', ['Awakened', '覚醒']],
  ['技能 / 其它', ['Skills / Other', 'スキル・その他']],
  ['角色皮肤', ['Outfits', '衣装']],
  ['多人场景', ['Group scenes', '複数人のシーン']],
  ['剧情互动', ['Story interactions', 'ストーリー操作']],
  ['角色', ['Characters', 'キャラクター']],
  ['皮肤', ['Outfits', '衣装']],
  ['全部角色', ['All characters', 'すべてのキャラクター']],
  ['排序', ['Sort', '並べ替え']],
  ['排序方式', ['Sort order', '並べ替え順']],
  ['类别 / 编号', ['Type / ID', '分類 / ID']],
  ['默认', ['Default', '既定']],
  ['名称', ['Name', '名前']],
  ['编号', ['ID', 'ID']],
  ['类型', ['Type', '種類']],
  ['↑ 升序', ['↑ Ascending', '↑ 昇順']],
  ['↓ 降序', ['↓ Descending', '↓ 降順']],
  ['上一页', ['Previous page', '前のページ']],
  ['下一页', ['Next page', '次のページ']],
  ['跳转到页码', ['Jump to page', 'ページに移動']],
  ['跳页', ['Jump', '移動']],
  ['输入页码后按回车', ['Enter a page number and press Enter', 'ページ番号を入力して Enter を押す']],
  ['上一项资源', ['Previous item', '前の素材']],
  ['下一项资源', ['Next item', '次の素材']],
  ['播放', ['Play', '再生']],
  ['播放或暂停', ['Play or pause', '再生・一時停止']],
  ['暂停', ['Pause', '一時停止']],
  ['播放调节', ['Playback', '再生調整']],
  ['调节', ['Adjust', '調整']],
  ['缩小面板', ['Compact panel', 'パネルを縮小']],
  ['点选中 · 点击画面选择部件', ['Picking · Tap the artwork', '選択中 · 画面をタップ']],
  ['播放控制', ['Playback controls', '再生操作']],
  ['播放进度', ['Timeline', '再生位置']],
  ['播放速度', ['Speed', '再生速度']],
  ['播放倍速', ['Playback speed', '再生速度']],
  ['动画播放进度', ['Animation progress', 'アニメの再生位置']],
  ['上一帧', ['Prev frame', '前のフレーム']],
  ['下一帧', ['Next frame', '次のフレーム']],
  ['后退 1 帧', ['Previous frame', '前のフレーム']],
  ['前进 1 帧', ['Next frame', '次のフレーム']],
  ['循环', ['Loop', 'ループ']],
  ['微调', ['Fine-tune', '微調整']],
  ['微调播放速度', ['Fine-tune playback speed', '再生速度を微調整']],
  ['展开', ['Show', '表示']],
  ['收起工具栏', ['Hide tools', 'ツールを閉じる']],
  ['展开工具栏', ['Show tools', 'ツールを表示']],
  ['动画', ['Animation', 'アニメ']],
  ['搜索动画', ['Search animations', 'アニメを検索']],
  ['资源版本', ['Variant', 'バージョン']],
  ['部件', ['Parts', 'パーツ']],
  ['搜索部件名称', ['Search parts', 'パーツ名で検索']],
  ['点选', ['Pick', '選択']],
  ['结束', ['End', '終了']],
  ['搜索', ['Find', '検索']],
  ['点选部件', ['Pick part', 'パーツを選択']],
  ['结束点选', ['End picking', '選択を終了']],
  ['部件编辑已开启', ['Part editing enabled', 'パーツ編集を開始しました']],
  ['部件编辑已关闭', ['Part editing closed', 'パーツ編集を終了しました']],
  ['已隐藏', ['Hidden', '非表示']],
  ['撤销', ['Undo', '元に戻す']],
  ['恢复全部', ['Show all', 'すべて表示']],
  ['隐藏', ['Hide', '非表示']],
  ['取消', ['Cancel', 'キャンセル']],
  ['更多', ['More', 'その他']],
  ['更多功能', ['More tools', 'その他のツール']],
  ['画面', ['View', '表示']],
  ['资源', ['Resource', '素材']],
  ['导出', ['Export', '書き出し']],
  ['导出静图或动画', ['Export image or motion', '画像・動きを書き出す']],
  ['导出类型', ['Export type', '書き出し形式']],
  ['放大画面', ['Zoom in', '拡大']],
  ['缩小画面', ['Zoom out', '縮小']],
  ['放大', ['Zoom in', '拡大']],
  ['缩小', ['Zoom out', '縮小']],
  ['舞台缩放', ['Stage zoom', '画面の拡大縮小']],
  ['复位', ['Reset', 'リセット']],
  ['复位视图', ['Reset view', '表示をリセット']],
  ['适应窗口', ['Fit to window', '画面に合わせる']],
  ['自定义裁切', ['Custom crop', 'カスタム切り抜き']],
  ['调整自定义裁切', ['Edit crop', '切り抜きを調整']],
  ['原始场景背景', ['Scene background', 'シーンの背景']],
  ['显示或隐藏原始场景背景', ['Show or hide the original scene background', 'シーンの元の背景を表示・非表示']],
  ['恢复默认画幅', ['Restore default framing', '既定の構図に戻す']],
  ['原始画面（未裁切）', ['Original framing', '元の構図']],
  ['重新加载当前资源', ['Reload resource', '素材を再読み込み']],
  ['恢复默认部件显示', ['Reset part visibility', 'パーツの表示をリセット']],
  ['静图', ['Image', '画像']],
  ['背景', ['Background', '背景']],
  ['背景颜色 / 预设', ['Background presets', '背景色とプリセット']],
  ['沉浸', ['Focus', '集中表示']],
  ['沉浸模式', ['Focus mode', '集中表示']],
  ['动画导出', ['Export motion', '動きを出力']],
  ['静图导出', ['Export image', '画像を出力']],
  ['导出动画', ['Export animation', 'アニメを書き出す']],
  ['导出 PNG', ['Export PNG', 'PNG を出力']],
  ['导出 PNG 立绘', ['Export PNG artwork', 'PNG で立ち絵を出力']],
  ['导出视频', ['Export video', '動画を書き出す']],
  ['视频', ['Video', '動画']],
  ['导出 GIF', ['Export GIF', 'GIF を出力']],
  ['透明背景', ['Transparent background', '透明背景']],
  ['透明 PNG 帧序列', ['Transparent PNG frames', '透過 PNG 連番']],
  ['画质', ['Quality', '画質']],
  ['默认质量', ['Default quality', '既定の画質']],
  ['中等质量', ['Medium', '標準']],
  ['高等质量', ['High', '高画質']],
  ['超清质量', ['Ultra', '最高画質']],
  ['无损质量', ['Lossless', '可逆圧縮']],
  ['自定义', ['Custom', 'カスタム']],
  ['编码格式', ['Codec', 'コーデック']],
  ['自动选择', ['Auto', '自動選択']],
  ['检测可用格式', ['Probe codecs', '対応形式を確認']],
  ['长边像素', ['Long edge (px)', '長辺 (px)']],
  ['帧率（帧/秒）', ['Frame rate (fps)', 'フレームレート (fps)']],
  ['目标码率（Mbps）', ['Target bitrate (Mbps)', '目標ビットレート (Mbps)']],
  ['换编码器重试', ['Retry with another codec', '別コーデックで再試行']],
  ['换编码器重新录制', ['Re-record with another codec', '別コーデックで再録画']],
  ['再次保存', ['Save again', 'もう一度保存']],
  ['互动', ['Interact', '操作']],
  ['互动设置', ['Interaction settings', '操作設定']],
  ['退出互动', ['Exit interaction', 'インタラクション終了']],
  ['更多互动设置', ['More interaction options', '詳細設定']],
  ['更多互动与动作', ['More interactions & actions', '詳細・アクション']],
  ['重新定位画面', ['Recenter view', '表示を再調整']],
  ['声音', ['Sound', 'サウンド']],
  ['声音与台词', ['Sound & voice lines', '音声とボイス']],
  ['取消静音', ['Unmute', 'ミュート解除']],
  ['随机台词', ['Random line', 'ランダム再生']],
  ['▶ 随机台词', ['▶ Random line', '▶ ランダム']],
  ['■ 停止', ['■ Stop', '■ 停止']],
  ['停止', ['Stop', '停止']],
  ['搜索台词', ['Search voice lines', 'ボイスを検索']],
  ['搜索台词名称…', ['Search voice lines…', 'ボイスを検索…']],
  ['点击立绘播台词', ['Tap artwork for voice', 'タップでボイス再生']],
  ['动画同步音效', ['Animation sound effects', 'アニメ効果音']],
  ['闲置自动播台词 (30s)', ['Auto idle voice (30s)', '待機ボイス (30秒)']],
  ['台词组', ['Voice set', 'ボイスセット']],
  ['普通', ['Normal', '通常']],
  ['好感度', ['Affection', '好感度']],
  ['上部图层（头/上景）', ['Upper region (Head / Top)', '上部レイヤー（頭・上景）']],
  ['中上图层（胸/臂）', ['Upper-mid region (Chest / Arms)', '中上レイヤー（胸・腕）']],
  ['中下图层（腰/腿）', ['Lower-mid region (Waist / Legs)', '中下レイヤー（腰・脚）']],
  ['底部图层（脚/地台）', ['Bottom region (Feet / Floor)', '下部レイヤー（足・床）']],
  ['前景图层（顶层）', ['Foreground layers (Top)', '前景レイヤー（最前面）']],
  ['中景图层（中层）', ['Midground layers (Mid)', '中景レイヤー（中間）']],
  ['后景图层（底层）', ['Background layers (Back)', '後景レイヤー（背面）']],
  ['角色主体', ['Character body', 'キャラクター本体']],
  ['服装与配饰', ['Outfit & accessories', '衣装・アクセサリー']],
  ['背景与特效', ['Background & effects', '背景・エフェクト']],
  ['其它部件', ['Other parts', 'その他のパーツ']],
  ['未归类部件', ['Uncategorized parts', '未分類パーツ']],
  ['辅助与隐藏层', ['Helper & hidden layers', '補助・非表示レイヤー']],
  ['加宽', ['Wider', '広く']],
  ['变窄', ['Narrower', '狭く']],
  ['搜索部件名称或分组', ['Search part name or group', 'パーツ名・グループを検索']],
  ['Spine · 爆裂演出', ['Spine · Burst', 'Spine · バースト']],
  ['Spine · 互动剧情', ['Spine · Interactive', 'Spine · インタラクティブ']],
  ['Spine · 全语音', ['Spine · Voiced', 'Spine · フルボイス']],
  ['Spine · 多图层', ['Spine · Multi-layer', 'Spine · 多層演出']],
  ['角色声音设置', ['Character audio', 'キャラクター音声設定']],
  ['全局搜索', ['Search all games', 'ゲーム横断検索']],
  ['语音', ['Voice', 'ボイス']],
  ['姿势', ['Pose', 'ポーズ']],
  ['视图', ['View', '表示']],
  ['重播', ['Replay', '再演']],
  ['跳过', ['Skip', 'スキップ']],
  ['定格', ['Still', '静止背景']],
  ['静音', ['Mute', 'ミュート']],
  ['加载中', ['Loading', '読み込み中']],
  ['重播合播', ['Replay Burst', 'バーストを再演']],
  ['跳过合播', ['Skip Burst', 'バーストをスキップ']],
  ['定格合播背景', ['Use still Burst background', 'バーストの静止背景を使う']],
  ['合播静音', ['Mute Burst', 'バーストをミュート']],
  ['新手指引', ['Guide', 'ガイド']],
  ['重新查看新手指引', ['Replay onboarding guide', 'ガイドをもう一度見る']],
  ['关闭指引', ['Close guide', 'ガイドを閉じる']],
  ['上一步', ['Back', '戻る']],
  ['下一步', ['Next', '次へ']],
  ['开始使用', ['Get started', '始める']],
  ['完成指引', ['Done', '完了']],
  ['自由缩放与互动舞台', ['Interactive zoomable stage', '自由に操作できるステージ']],
  ['滚轮缩放画面、按住拖动画布，双击空白或按 F 一键适应窗口；在支持互动的立绘上点击、长按或拖动，可直接触发角色动作与台词。', ['Scroll to zoom, drag to pan, and double-click or press F to fit. On interactive artwork, tap, hold, or drag to trigger reactions and voice lines.', 'ホイールで拡大縮小、ドラッグで移動、ダブルクリックや F キーで画面に合わせます。対応立ち絵はタップ・長押し・ドラッグで反応やボイスを再生できます。']],
  ['滚轮 缩放', ['Scroll: Zoom', 'ホイール 拡大縮小']],
  ['拖动 平移', ['Drag: Pan', 'ドラッグ 移動']],
  ['F 适应窗口', ['F: Fit view', 'F 画面に合わせる']],
  ['Space 播放/暂停', ['Space: Play / Pause', 'Space 再生/一時停止']],
  ['左侧目录 · 按角色与分类查找', ['Catalog · Browse by character & filter', '左メニュー・キャラ別と分類で探す']],
  ['点「按角色」可将同一角色的全部皮肤、立绘与演出聚合浏览；点「分类」筛选类型或搜索名称；拖动目录右边缘可自由调节宽窄，双击恢复默认。', ['Click "By character" to group all skins and scenes per character, use "Filter" to narrow types or search, and drag the right edge to resize (double-click to reset).', '「キャラ別」で同一キャラの衣装や演出をまとめて表示、「分類」で絞り込みや検索ができます。右端をドラッグして幅を調整でき、ダブルクリックで初期幅に戻ります。']],
  ['按角色 聚合浏览', ['By character view', 'キャラ別まとめ']],
  ['拖动右边缘 调宽窄', ['Drag right edge to resize', '右端ドラッグで幅調整']],
  ['/ 快速搜索', ['/: Quick search', '/ クイック検索']],
  ['切换游戏、翻页与一键收藏', ['Switch games, step items & favorite', 'ゲーム切替・送り・お気に入り']],
  ['点击左上角图标可快速切换 6 款游戏或返回首页；「收起/目录」原地开关侧栏无需移鼠标；收起目录后，下方磨砂栏会显示当前名称与收藏星标。', ['Click the top-left logo to switch among all 6 games or return home. Toggle the sidebar in place, and view the active title & favorite star in the pill below when collapsed.', '左上のロゴから6タイトルを切り替え・ホームへ戻れます。「閉じる/素材」はその場で開閉でき、閉じた状態では下に現在の名前とお気に入り星が表示されます。']],
  ['← / → 切换立绘', ['← / →: Prev / Next', '← / → 前後の素材']],
  ['S 收藏当前项', ['S: Favorite', 'S お気に入り']],
  ['播放控制与动画切换合一', ['Unified playback & animations', '再生コントロールとアニメ切替']],
  ['点击「播放」可拖动进度条、逐帧微调、切换循环，并在下方直接搜索切换所有动画；不常用的「播放速度」与「背景特效」默认折叠，按需展开。', ['Open "Play" to scrub the timeline, step frame-by-frame, toggle looping, and search or switch animations directly below. Speed and effect timelines stay collapsed until needed.', '「再生」からシークバー・コマ送り・ループ切替と下部のアニメ検索・切替をまとめて操作できます。再生速度や背景エフェクトは必要に応じて展開できます。']],
  ['动画已合入播放面板', ['Animations merged in Play', 'アニメ一覧を再生に統合']],
  ['部件显隐、声音台词与导出', ['Parts, sound & export tools', 'パーツ・音声・書き出し']],
  ['「部件」支持按部位整组一键隐藏或点选画面隐藏；「声音」整合全站音量与单击即播台词；「导出」一站式支持静图 PNG、视频与 GIF；拖动右侧面板左边缘可调宽窄。', ['"Parts" lets you hide body groups or pick directly on the canvas. "Sound" offers master volume and one-tap voice lines. "Export" supports PNG, video, and GIF. Drag the panel left edge to resize.', '「パーツ」で部位グループ単位や画面タップでの非表示、「サウンド」で全体音量とワンクリック再生、「書き出し」でPNG・動画・GIF出力が可能です。パネル左端で幅調整できます。']],
  ['贴边原地展开', ['Dock opens in place', 'サイドバーからその場で展開']],
  ['拖动左边缘 调宽窄', ['Drag left edge to resize', '左端ドラッグで幅調整']],
  ['I 沉浸模式', ['I: Focus mode', 'I 集中表示']],
  ['网站设置、极简模式与快捷键', ['Settings, minimal mode & shortcuts', 'サイト設定・ミニマルモード']],
  ['点击右下角「设置」可开启极简模式、切换 5 种强调色、配置默认画幅/背景/导出画质与备份数据；随时可在此重看新手指引或查看完整快捷键。', ['Open Settings in the bottom-right to enable Minimal mode, pick from 5 accent colors, configure defaults, back up data, or replay this guide anytime.', '右下の「設定」からミニマルモード、5色のアクセントカラー、既定の構図・背景・画質、バックアップや本ガイドの再表示を行えます。']],
  ['5 种强调色', ['5 accent colors', '5色のアクセント']],
  ['Ctrl+K 全局搜索', ['Ctrl+K: Global search', 'Ctrl+K 横断検索']],
  ['选择游戏进入动态立绘库', ['Pick a game to explore', 'ゲームを選んで閲覧開始']],
  ['首次进舞台自动指引', ['Auto stage tour on first visit', '初回ステージ自動ガイド']],
  ['导入本地 Spine 与 Live2D 模型', ['Import local Spine & Live2D models', 'ローカルの Spine・Live2D を読み込み']],
  ['点击此处可直接打开本地文件夹或 ZIP 压缩包，在浏览器内离线预览、播放动画、隐藏部件与导出图片或视频。', ['Open a local folder or ZIP archive directly in your browser to preview animations, hide parts, and export images or videos completely offline.', 'ローカルのフォルダーや ZIP を直接開き、ブラウザ内でオフラインのままアニメ再生・パーツ非表示・書き出しができます。']],
  ['支持 Spine / Live2D', ['Spine & Live2D', 'Spine / Live2D 対応']],
  ['离线本地解析', ['100% local in browser', '完全ローカル処理']],
  ['个性设置与随时重看指引', ['Customize & replay guide anytime', '設定とガイドの再表示']],
  ['在「设置」中可切换极简模式、5 种强调色、语言、默认进场方式与导出画质，也可在「数据与帮助」中导出备份或随时重新打开新手指引。', ['Use Settings to toggle Minimal mode, pick an accent color, change language or export defaults, back up preferences, or replay this guide under Data & Help.', '「設定」でミニマルモード・アクセント色・言語・書き出し既定を変更でき、「データとヘルプ」からバックアップやガイド再表示が可能です。']],
  ['备份导入/导出', ['Backup import/export', 'バックアップ入出力']],
]);

const scopes = {
  shell: '#home,#context-nav,#game-rail,#resources,#catalog-hint,#catalog-start,#loading,#site-tools,#settings,.rail-tooltip,#onboarding-tour',
  viewer: '#toolStrip,#siteMobileDock,#playbar,#floatPanel,.site-picking-bar,.ctx-menu,.arthub-tool-popup,.grid-head,#catalog-editor,#gridPagination,#kPal,.export-progress,.toast,.stage-zoom-hud,.rail-tooltip',
};
const sourceContent = 'script,style,textarea,.updates li,.notice p,.resource-row,.parts-list,.thumb-card,#filterChips,#pbTime,#stage-title';
const attributes = ['aria-label', 'title', 'placeholder', 'data-action-label', 'data-workspace-label', 'data-rail-tip'];
const attributed = attributes.map(name => '[' + name + ']').join(',');

export function translateLabel(text, locale) {
  const index = languages.indexOf(locale) - 1;
  if (index < 0) return text;
  const exact = labels.get(text)?.[index];
  if (exact) return exact;
  const count = text.match(/^(?:(全部|已隐藏) )?([\d,]+)(?:\s*项)?$/u);
  if (count && (count[1] || text.endsWith('项'))) {
    if (count[1]) return translateLabel(count[1], locale) + ' ' + count[2];
    return count[2] + (index === 0 ? ' items' : ' 件');
  }
  const loading = text.match(/^正在打开(.+)…$/u);
  if (loading) {
    const game = translateLabel(loading[1], locale);
    return index === 0 ? 'Opening ' + game + '…' : game + ' を開いています…';
  }
  const current = text.match(/^切换游戏，当前目录为(.+)$/u);
  if (current) return translateLabel('切换游戏', locale) + ' · ' + translateLabel(current[1], locale);
  const shortcut = text.match(/^(.+?)\s+\(([^)]+)\)$/u);
  if (shortcut && labels.has(shortcut[1]))
    return translateLabel(shortcut[1], locale) + ' (' + shortcut[2] + ')';
  return text;
}

export function bindLanguage(doc, surface) {
  const scope = scopes[surface];
  const originals = new WeakMap();
  let locale = '';
  const included = (element) =>
    element?.closest(scope) && !element.closest(sourceContent);

  function apply(node, property, value, write) {
    const previous = originals.get(node)?.get(property);
    const source = previous?.translated === value ? previous.source : value;
    if (!source || (!previous && !/[\p{Script=Han}]/u.test(source))) return;
    const normalized = source.trim();
    const translation = translateLabel(normalized, locale);
    const translated = source.replace(normalized, () => translation);
    if (translated === value) return;
    let values = originals.get(node);
    if (!values) originals.set(node, (values = new Map()));
    values.set(property, { source, translated });
    write(translated);
  }

  function applyAttributes(element) {
    if (!included(element)) return;
    for (const attribute of attributes) {
      apply(element, attribute, element.getAttribute(attribute), value => element.setAttribute(attribute, value));
    }
  }

  function applyText(node) {
    if (included(node.parentElement)) apply(node, 'text', node.data, value => (node.data = value));
  }

  function scan(node) {
    if (node.nodeType === 3) {
      applyText(node);
      return;
    }
    if (node.nodeType !== 1) return;
    const roots = node.closest(scope) ? [node] : node.querySelectorAll(scope);
    for (const root of roots) {
      if (!included(root)) continue;
      const text = doc.createTreeWalker(root, 4);
      while (text.nextNode()) applyText(text.currentNode);
      applyAttributes(root);
      for (const element of root.querySelectorAll(attributed))
        applyAttributes(element);
    }
  }

  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'attributes') applyAttributes(change.target);
      else if (change.type === 'characterData') applyText(change.target);
      else for (const node of change.addedNodes) scan(node);
    }
  });

  return {
    set(value) {
      const next = languages.includes(value) ? value : languages[0];
      if (locale === next) return;
      const hadTranslations = locale && locale !== languages[0];
      locale = next;
      doc.documentElement.lang = locale;
      observer.disconnect();
      if (!hadTranslations && locale === languages[0]) return;
      scan(doc.body);
      if (locale !== languages[0]) observer.observe(doc.body, {
        attributes: true,
        attributeFilter: attributes,
        childList: true,
        characterData: true,
        subtree: true,
      });
    },
    dispose() {
      observer.disconnect();
    },
  };
}
