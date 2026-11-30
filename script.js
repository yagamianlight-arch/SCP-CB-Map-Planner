// --- БАЗОВЫЕ НАСТРОЙКИ ---
const GRID_SIZE = 40; 
const container = document.getElementById('canvas-container');
let currentLayerIndex = 0;
const layers = {}; 

let currentTool = 'none';
let selectedItem = null; 
let customRoomsLibrary = []; 
let history = []; 

let snapRooms = true;
let snapDoors = true;
let snapObjects = true;
let isTextMoving = false; 

let activeRoom = null; 
let editingRoomInstance = null; 
let editingLibraryIndex = null; 
const tooltip = document.getElementById('room-tooltip');

// Аккаунты
let currentUser = null; 
let accounts = JSON.parse(localStorage.getItem('scp_accounts')) || {};
let bannedUsers = JSON.parse(localStorage.getItem('banned_users')) || [];

const SCP_LIST = [{ id: '173', name: 'SCP-173', icon: '💀' }, { id: '106', name: 'SCP-106', icon: '🕷️' }];
const ITEM_LIST = [{ id: 'key1', name: 'Карта 1 ур.', icon: '🟨' }, { id: 'medkit', name: 'Аптечка', icon: '💊' }];
const SPECIAL_LIST = [{ id: 'tesla', name: 'Tesla Gate', icon: '⚡' }, { id: 'check', name: 'Checkpoint', icon: '🛑' }, { id: 'decon', name: 'Деконтаминация', icon: '☣️' }];

// --- ИНИЦИАЛИЗАЦИЯ СЦЕНЫ ---
const stage = new Konva.Stage({ container: 'canvas-container', width: container.offsetWidth, height: container.offsetHeight, draggable: true });
const gridLayer = new Konva.Layer({ listening: false });
const pixelLayer = new Konva.Layer(); 
stage.add(gridLayer);
stage.add(pixelLayer);

function getActiveLayer() { return layers[currentLayerIndex]; }
function createLayer(index) { const layer = new Konva.Layer(); stage.add(layer); layers[index] = layer; return layer; }
createLayer(0); 

function drawGrid() {
    gridLayer.destroyChildren();
    const gW = container.offsetWidth * 3, gH = container.offsetHeight * 3;
    for (let x = 0; x < gW; x += GRID_SIZE) gridLayer.add(new Konva.Line({ points: [x, 0, x, gH], stroke: '#555', strokeWidth: 1.5 }));
    for (let y = 0; y < gH; y += GRID_SIZE) gridLayer.add(new Konva.Line({ points: [0, y, gW, y], stroke: '#555', strokeWidth: 1.5 }));
    gridLayer.draw();
}
drawGrid();

window.addEventListener('resize', () => { stage.width(container.offsetWidth); stage.height(container.offsetHeight); drawGrid(); });
function showToast(msg) { const toast = document.getElementById('toast'); toast.innerText = msg; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 2000); }

// --- СИСТЕМА СЛОЕВ ---
function updateLayerVisibility() {
    document.getElementById('current-layer-display').innerText = `Этаж: ${currentLayerIndex}`;
    const sortedIndices = Object.keys(layers).map(Number).sort((a, b) => a - b);
    sortedIndices.forEach(idx => {
        const layer = layers[idx]; const diff = currentLayerIndex - idx;
        if (diff === 0) { layer.opacity(1); layer.listening(true); }
        else if (diff === 1) { layer.opacity(0.2); layer.listening(false); }
        else { layer.opacity(0); layer.listening(false); }
    });
}
document.getElementById('layer-up').onclick = () => { currentLayerIndex++; if (!layers[currentLayerIndex]) createLayer(currentLayerIndex); updateLayerVisibility(); };
document.getElementById('layer-down').onclick = () => { currentLayerIndex--; if (!layers[currentLayerIndex]) createLayer(currentLayerIndex); updateLayerVisibility(); };
updateLayerVisibility();

// --- УМНЫЙ АВТОСНЕП ---
function getDoorsAbsolute(room) {
    const doors = []; const gridData = room.getAttr('gridData'); if (!gridData) return doors;
    const transform = room.getAbsoluteTransform().copy(); const scale = 4; 
    for (let i = 0; i < 2500; i++) {
        const val = gridData[i];
        if (val === 3 || val === 4 || val === 5) {
            const r = Math.floor(i / 50), c = i % 50;
            const absPt = transform.point({ x: c * scale + 2, y: r * scale + 2 });
            doors.push({ x: absPt.x, y: absPt.y });
        }
    }
    return doors;
}

function snapToDoors(draggedRoom) {
    if (!snapDoors) return false;
    const draggedDoors = getDoorsAbsolute(draggedRoom); if (draggedDoors.length === 0) return false;
    const activeLayer = getActiveLayer();
    const allRooms = activeLayer.find('.custom_room').filter(r => r !== draggedRoom);
    let bestDelta = null; let minDist = 12; 

    allRooms.forEach(room => {
        const roomDoors = getDoorsAbsolute(room);
        draggedDoors.forEach(d1 => {
            roomDoors.forEach(d2 => {
                const dist = Math.sqrt(Math.pow(d1.x - d2.x, 2) + Math.pow(d1.y - d2.y, 2));
                if (dist < minDist) { minDist = dist; bestDelta = { x: d2.x - d1.x, y: d2.y - d1.y }; }
            });
        });
    });
    if (bestDelta) { draggedRoom.x(draggedRoom.x() + bestDelta.x); draggedRoom.y(draggedRoom.y() + bestDelta.y); return true; }
    return false;
}

// --- РЕДАКТОР КОМНАТ ---
const modal = document.getElementById('room-editor-modal');
let edStage, edLayer, edGrid = Array(2500).fill(0), edBrush = 1;
const ED_CELL_SIZE = 12; 

function initEditor() {
    modal.style.display = 'block';
    if (editingRoomInstance) {
        edGrid = [...editingRoomInstance.getAttr('gridData')];
        document.getElementById('room-name-input').value = editingRoomInstance.getAttr('roomName');
    } else if (editingLibraryIndex !== null) {
        edGrid = [...customRoomsLibrary[editingLibraryIndex].grid];
        document.getElementById('room-name-input').value = customRoomsLibrary[editingLibraryIndex].name;
    } else {
        edGrid = Array(2500).fill(0); document.getElementById('room-name-input').value = `Новая комната`;
    }
    
    if (edStage) edStage.destroy();
    edStage = new Konva.Stage({ container: 'editor-canvas-container', width: 600, height: 600 });
    const edBgLayer = new Konva.Layer(); edLayer = new Konva.Layer();
    edStage.add(edBgLayer); edStage.add(edLayer);
    
    edBgLayer.add(new Konva.Rect({ x: 0, y: 0, width: 600, height: 600, fill: '#111' }));
    for (let i = 0; i <= 50; i++) {
        edBgLayer.add(new Konva.Line({ points: [i * ED_CELL_SIZE, 0, i * ED_CELL_SIZE, 600], stroke: '#333', strokeWidth: 1 }));
        edBgLayer.add(new Konva.Line({ points: [0, i * ED_CELL_SIZE, 600, i * ED_CELL_SIZE], stroke: '#333', strokeWidth: 1 }));
    }
    
    for (let i = 0; i < 2500; i++) { if (edGrid[i] !== 0) drawEditorPixel(i, edGrid[i]); }
    edLayer.draw();
    
    document.getElementById('editor-zoom').value = 4; document.getElementById('zoom-val').innerText = "1x";
    edStage.scale({ x: 1, y: 1 }); edStage.position({ x: 0, y: 0 });

    let isDrawing = false;
    edStage.on('mousedown touchstart', (e) => { if(e.evt.button === 0) { isDrawing = true; drawPixel(); }});
    edStage.on('mousemove touchmove', () => { if (isDrawing) drawPixel(); });
    edStage.on('mouseup touchend', () => isDrawing = false);
    edStage.container().addEventListener('contextmenu', (e) => e.preventDefault());
}

function getBrushColor(br, zone) {
    if (br === 3) return '#f44336';
    if (br === 5) return '#4caf50';
    if (br === 6) return '#00bcd4';
    if (zone === 'light') return br === 1 ? '#666' : '#222';
    if (zone === 'heavy') return br === 1 ? '#b71c1c' : '#4a0000'; 
    if (zone === 'entrance') return br === 1 ? '#eee' : '#c0a000'; 
    return '#666';
}

function drawEditorPixel(idx, brush) {
    const r = Math.floor(idx / 50), c = idx % 50;
    const zone = document.getElementById('editor-zone') ? document.getElementById('editor-zone').value : 'light';
    let color = getBrushColor(brush, zone);
    if (brush === 0) color = '#111';
    edLayer.add(new Konva.Rect({ x: c * ED_CELL_SIZE, y: r * ED_CELL_SIZE, width: ED_CELL_SIZE, height: ED_CELL_SIZE, fill: color }));
}

function drawPixel() {
    const pos = edStage.getRelativePointerPosition(); if(!pos) return;
    const c = Math.floor(pos.x / ED_CELL_SIZE), r = Math.floor(pos.y / ED_CELL_SIZE);
    if (c < 0 || c >= 50 || r < 0 || r >= 50) return;
    const idx = r * 50 + c;
    if (edGrid[idx] === edBrush) return; 
    edGrid[idx] = edBrush;
    drawEditorPixel(idx, edBrush); edLayer.draw();
}

document.getElementById('editor-zoom').oninput = (e) => {
    if (!edStage) return;
    const scale = parseFloat(e.target.value) / 4; document.getElementById('zoom-val').innerText = scale + "x";
    edStage.scale({ x: scale, y: scale });
    const center = { x: 300, y: 300 };
    const mousePointTo = { x: (center.x - edStage.x()) / edStage.scaleX(), y: (center.y - edStage.y()) / edStage.scaleY() };
    edStage.position({ x: center.x - mousePointTo.x * scale, y: center.y - mousePointTo.y * scale }); edStage.draw();
};

document.querySelectorAll('.brush-btn').forEach(btn => {
    btn.onclick = () => { document.querySelectorAll('.brush-btn').forEach(b => b.classList.remove('active')); btn.classList.add('active'); edBrush = parseInt(btn.dataset.brush); };
});

document.getElementById('btn-custom-room').onclick = () => { editingRoomInstance = null; editingLibraryIndex = null; initEditor(); };
document.getElementById('close-room-btn').onclick = () => { modal.style.display = 'none'; editingRoomInstance = null; editingLibraryIndex = null; };

document.getElementById('save-room-btn').onclick = () => {
    const name = document.getElementById('room-name-input').value || 'Без названия';
    if (editingLibraryIndex !== null) { customRoomsLibrary[editingLibraryIndex].name = name; customRoomsLibrary[editingLibraryIndex].grid = [...edGrid]; showToast(`Обновлено!`); editingLibraryIndex = null; } 
    else if (editingRoomInstance) {
        saveHistory(); const oldX = editingRoomInstance.x(), oldY = editingRoomInstance.y(), oldRot = editingRoomInstance.rotation();
        editingRoomInstance.destroy(); const newRoom = createRoomFromTemplate({ grid: [...edGrid] }, oldX, oldY, name);
        newRoom.rotation(oldRot); getActiveLayer().add(newRoom); getActiveLayer().draw(); editingRoomInstance = null; showToast(`Обновлено!`);
    } else { customRoomsLibrary.push({ name: name, grid: [...edGrid] }); showToast(`Добавлено!`); }
    updateRoomLibraryUI(); modal.style.display = 'none';
};

// --- БИБЛИОТЕКА КОМНАТ ---
function updateRoomLibraryUI() {
    const lib = document.getElementById('room-library'); lib.innerHTML = '';
    if (customRoomsLibrary.length === 0) { lib.innerHTML = '<div style="color:#888; font-size:12px; text-align:center;">Пока пусто...</div>'; return; }
    customRoomsLibrary.forEach((room, index) => {
        const itemDiv = document.createElement('div'); itemDiv.className = 'lib-item';
        const nameSpan = document.createElement('span'); nameSpan.className = 'lib-name'; nameSpan.innerText = room.name;
        const actions = document.createElement('div'); actions.className = 'lib-actions';
        const btnChoose = document.createElement('button'); btnChoose.innerText = '📍'; btnChoose.onclick = () => { currentTool = 'place_room'; selectedItem = room; showToast(`Выбрана: ${room.name}`); };
        const btnEdit = document.createElement('button'); btnEdit.innerText = '✏️'; btnEdit.onclick = () => { editingLibraryIndex = index; editingRoomInstance = null; initEditor(); };
        const btnDelete = document.createElement('button'); btnDelete.innerText = '🗑️'; btnDelete.onclick = () => { if(confirm(`Удалить?`)) { customRoomsLibrary.splice(index, 1); updateRoomLibraryUI(); } };
        const btnExport = document.createElement('button'); btnExport.innerText = '📤'; btnExport.onclick = () => { const blob = new Blob([JSON.stringify({ name: room.name, grid: room.grid })], { type: "application/json" }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${room.name}.json`; a.click(); };
        actions.append(btnChoose, btnEdit, btnDelete, btnExport); itemDiv.append(nameSpan, actions); lib.appendChild(itemDiv);
    });
}

document.getElementById('btn-import-room').onclick = () => { document.getElementById('import-room-json').click(); };
document.getElementById('import-room-json').onchange = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => { try { const data = JSON.parse(ev.target.result); if (data.name && data.grid && data.grid.length === 2500) { customRoomsLibrary.push({ name: data.name, grid: data.grid }); updateRoomLibraryUI(); showToast(`Добавлена!`); } } catch (err) {} };
    reader.readAsText(file); e.target.value = ''; 
};

// --- СОЗДАНИЕ КОМНАТЫ ---
function createRoomFromTemplate(template, x, y, customName = "Комната", customLabel = "") {
    const group = new Konva.Group({ x: x, y: y, draggable: true, name: 'custom_room', offsetX: 100, offsetY: 100 });
    const scale = 4; 
    group.setAttr('gridData', [...template.grid]); group.setAttr('roomName', customName); group.setAttr('roomLabel', customLabel);
    
    for (let i = 0; i < 2500; i++) {
        const val = template.grid[i]; if (val === 0 || val === undefined) continue;
        const r = Math.floor(i / 50), c = i % 50;
        let color = val === 1 ? '#666' : (val === 2 ? '#222' : (val === 3 ? '#f44336' : (val === 5 ? '#4caf50' : '#00bcd4')));
        group.add(new Konva.Rect({ x: c * scale, y: r * scale, width: scale, height: scale, fill: color }));
    }

    const txtX = group.getAttr('textX') !== undefined ? group.getAttr('textX') : 0;
    const txtY = group.getAttr('textY') !== undefined ? group.getAttr('textY') : 90;
    if (customLabel) group.add(new Konva.Text({ x: txtX, y: txtY, text: customLabel, fontSize: 16, fill: 'yellow', width: 200, align: 'center', name: 'room_text', draggable: false }));

    group.on('mouseenter', () => { tooltip.style.display = 'block'; stage.on('mousemove.tooltip', () => { const pos = stage.getPointerPosition(); tooltip.style.left = (pos.x + 15) + 'px'; tooltip.style.top = (pos.y + 15) + 'px'; }); });
    group.on('mouseleave', () => { tooltip.style.display = 'none'; stage.off('mousemove.tooltip'); });
    
    group.on('click tap', (e) => {
        if(e.evt && e.evt.button === 2) return; 
        e.cancelBubble = true;
        if (activeRoom) activeRoom.strokeEnabled(false); 
        activeRoom = group; activeRoom.strokeEnabled(true); activeRoom.stroke('cyan'); activeRoom.strokeWidth(4);
        document.getElementById('mobile-controls').style.display = 'flex'; getActiveLayer().draw();
    });

    group.on('contextmenu', (e) => { 
        e.evt.preventDefault(); 
        if (activeRoom) activeRoom.strokeEnabled(false); 
        activeRoom = group; activeRoom.strokeEnabled(true); activeRoom.stroke('cyan'); activeRoom.strokeWidth(4);
        document.getElementById('settings-room-name').innerText = activeRoom.getAttr('roomName');
        document.getElementById('room-label-input').value = activeRoom.getAttr('roomLabel') || '';
        document.getElementById('room-settings-modal').style.display = 'block';
        
        // Сброс режима перемещения текста
        isTextMoving = false; activeRoom.draggable(true); 
        const txtNode = activeRoom.findOne('.room_text'); if(txtNode) txtNode.draggable(false);
        document.getElementById('set-move-text').innerText = "✋ Переместить текст";
        document.getElementById('set-move-text').style.background = "#ff9800"; document.getElementById('set-move-text').style.color = "#111";
        
        getActiveLayer().draw();
    });
    
    group.on('dragstart', () => { saveHistory(); });
    group.on('dragend', () => {
        let snapped = snapToDoors(group);
        if (!snapped && snapRooms) {
            let topLeftX = Math.round((group.x() - 100) / 4) * 4; let topLeftY = Math.round((group.y() - 100) / 4) * 4;
            group.x(topLeftX + 100); group.y(topLeftY + 100);
        }
        getActiveLayer().draw();
    });
    return group;
}

// --- МЕНЮ НАСТРОЕК ---
document.getElementById('set-close').onclick = () => { document.getElementById('room-settings-modal').style.display = 'none'; };

document.getElementById('set-label').onclick = () => {
    if (activeRoom) {
        saveHistory();
        const lbl = document.getElementById('room-label-input').value;
        activeRoom.setAttr('roomLabel', lbl);
        const oldText = activeRoom.findOne('.room_text'); if (oldText) oldText.destroy();
        if (lbl) {
            const txtX = activeRoom.getAttr('textX') || 0;
            const txtY = activeRoom.getAttr('textY') || 90;
            activeRoom.add(new Konva.Text({ x: txtX, y: txtY, text: lbl, fontSize: 16, fill: 'yellow', width: 200, align: 'center', name: 'room_text', draggable: false }));
        }
        getActiveLayer().draw(); showToast("Текст обновлен");
    }
};

document.getElementById('set-move-text').onclick = () => {
    if (!activeRoom) return;
    const textNode = activeRoom.findOne('.room_text');
    if (!textNode) return showToast("На этой комнате нет текста!");
    
    isTextMoving = !isTextMoving;
    activeRoom.draggable(!isTextMoving);
    textNode.draggable(isTextMoving);
    
    if (isTextMoving) {
        showToast("Режим перемещения ВКЛ. Двигайте текст.");
        document.getElementById('set-move-text').innerText = "✅ Готово (Выйти)";
        document.getElementById('set-move-text').style.background = "#4ae288";
        
        textNode.off('dragend');
        textNode.on('dragend', () => {
            activeRoom.setAttr('textX', textNode.x());
            activeRoom.setAttr('textY', textNode.y());
            saveHistory();
        });
    } else {
        showToast("Текст закреплен.");
        document.getElementById('set-move-text').innerText = "✋ Переместить текст";
        document.getElementById('set-move-text').style.background = "#ff9800";
    }
};

document.getElementById('set-rotate').onclick = () => { if (activeRoom) { saveHistory(); activeRoom.rotation((activeRoom.rotation() + 90) % 360); getActiveLayer().draw(); } };
document.getElementById('set-z-front').onclick = () => { if (activeRoom) { saveHistory(); activeRoom.moveToTop(); getActiveLayer().draw(); } };
document.getElementById('set-z-back').onclick = () => { if (activeRoom) { saveHistory(); activeRoom.moveToBottom(); getActiveLayer().draw(); } };
document.getElementById('set-edit').onclick = () => { if (activeRoom) { editingRoomInstance = activeRoom; editingLibraryIndex = null; document.getElementById('room-settings-modal').style.display = 'none'; initEditor(); } };
document.getElementById('set-delete').onclick = () => { if (activeRoom) { saveHistory(); activeRoom.destroy(); activeRoom = null; getActiveLayer().draw(); document.getElementById('room-settings-modal').style.display = 'none'; document.getElementById('mobile-controls').style.display = 'none'; showToast("Удалено"); } };

// --- ГОРЯЧИЕ КЛАВИШИ ---
window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return; 
    if (e.ctrlKey && e.key.toLowerCase() === 'z') document.getElementById('undo-btn').click();
    if (e.key.toLowerCase() === 'e' || e.key.toLowerCase() === 'у') {
        if (activeRoom) {
            document.getElementById('settings-room-name').innerText = activeRoom.getAttr('roomName');
            document.getElementById('room-label-input').value = activeRoom.getAttr('roomLabel') || '';
            document.getElementById('room-settings-modal').style.display = 'block';
        }
    }
});

document.getElementById('mob-rotate').onclick = () => document.getElementById('set-rotate').click();
document.getElementById('mob-delete').onclick = () => document.getElementById('set-delete').click();
document.getElementById('mob-settings').onclick = () => document.getElementById('set-label').click();

// --- ПИКСЕЛЬНАЯ КИСТЬ ---
let isDrawingPixel = false;
document.getElementById('btn-pixel').onclick = function() {
    currentTool = 'pixel'; document.getElementById('selection-panel').style.display = 'none';
    document.querySelectorAll('button').forEach(b => b.classList.remove('active')); this.classList.add('active');
    showToast("Режим кисти");
};

pixelLayer.on('mousedown touchstart', (e) => {
    if (currentTool !== 'pixel') return;
    if(e.evt.button === 2) return; 
    isDrawingPixel = true; drawMapPixel();
});
pixelLayer.on('mousemove touchmove', () => { if (isDrawingPixel && currentTool === 'pixel') drawMapPixel(); });
pixelLayer.on('mouseup touchend', () => isDrawingPixel = false);

function drawMapPixel() {
    const pos = stage.getPointerPosition();
    const color = document.getElementById('pixel-color').value;
    const x = Math.floor(pos.x / 4) * 4; const y = Math.floor(pos.y / 4) * 4;
    pixelLayer.add(new Konva.Rect({ x: x, y: y, width: 4, height: 4, fill: color, name: 'pixel_draw' }));
    pixelLayer.draw();
}

// --- КЛИКИ НА СЦЕНЕ ---
stage.on('click tap', function (e) {
    if (e.evt && e.evt.button === 2) return; 
    if (currentTool === 'none') return;
    const activeLayer = getActiveLayer();

    if (currentTool === 'eraser') {
        let target = e.target;
        while (target && target.name() !== 'custom_room' && target.name() !== 'obj' && target.name() !== 'ladder_icon' && target !== activeLayer && target !== pixelLayer) { target = target.getParent(); }
        if (target && target.name() === 'pixel_draw') { target.destroy(); pixelLayer.draw(); return; }
        if (target && (target.name() === 'custom_room' || target.name() === 'obj' || target.name() === 'ladder_icon')) {
            saveHistory(); target.destroy(); if(target === activeRoom) activeRoom = null; activeLayer.draw();
        } else if (e.target.getParent() === activeLayer) {
            saveHistory(); e.target.destroy(); activeLayer.draw();
        }
        return;
    }

    const pos = stage.getPointerPosition();
    if (currentTool === 'place_room') {
        if (!selectedItem) return;
        saveHistory(); const placeX = Math.round(pos.x / 4) * 4; const placeY = Math.round(pos.y / 4) * 4;
        const newRoom = createRoomFromTemplate(selectedItem, placeX, placeY, selectedItem.name);
        activeLayer.add(newRoom); activeLayer.draw(); return;
    }

    let snapX = snapObjects ? Math.floor(pos.x / GRID_SIZE) * GRID_SIZE + 20 : pos.x;
    let snapY = snapObjects ? Math.floor(pos.y / GRID_SIZE) * GRID_SIZE + 20 : pos.y;

    if (currentTool === 'scp' || currentTool === 'item' || currentTool === 'special') {
        if (!selectedItem) { showToast("Выберите объект!"); return; }
        saveHistory();
        const obj = new Konva.Text({ x: snapX, y: snapY, text: selectedItem.icon, fontSize: 24, draggable: true, name: 'obj' });
        obj.on('dragend', () => { if (snapObjects) obj.position({ x: Math.floor(obj.x() / GRID_SIZE) * GRID_SIZE + 20, y: Math.floor(obj.y() / GRID_SIZE) * GRID_SIZE + 20 }); activeLayer.draw(); });
        activeLayer.add(obj); activeLayer.draw();
    }

    if (currentTool === 'ladder') {
        saveHistory();
        const ladder = new Konva.Text({ x: snapX, y: snapY, text: '🪜', fontSize: 28, draggable: true, name: 'ladder_icon' });
        activeLayer.add(ladder); activeLayer.draw();
    }
});

// --- ПАНЕЛЬ ВЫБОРА ---
const selPanel = document.getElementById('selection-panel'); const selItems = document.getElementById('sel-items');
function openSelectionPanel(title, items) {
    document.getElementById('sel-title').innerText = title; selItems.innerHTML = ''; selPanel.style.display = 'block';
    items.forEach(item => {
        const div = document.createElement('div'); div.className = 'sel-item'; div.innerHTML = `${item.icon || ''} ${item.name}`;
        div.onclick = () => { document.querySelectorAll('.sel-item').forEach(el => el.classList.remove('active')); div.classList.add('active'); selectedItem = item; };
        selItems.appendChild(div);
    });
}
document.getElementById('btn-scp').onclick = () => { currentTool = 'scp'; openSelectionPanel("SCP", SCP_LIST); };
document.getElementById('btn-item').onclick = () => { currentTool = 'item'; openSelectionPanel("Предметы", ITEM_LIST); };
document.getElementById('btn-special').onclick = () => { currentTool = 'special'; openSelectionPanel("Спец", SPECIAL_LIST); };
document.getElementById('btn-ladder').onclick = () => { currentTool = 'ladder'; selPanel.style.display = 'none'; };
document.getElementById('btn-eraser').onclick = () => { currentTool = 'eraser'; selPanel.style.display = 'none'; };

// --- АККАУНТЫ И ПРОФИЛЬ ---
function updateUserUI() {
    const uDisp = document.getElementById('user-display');
    const btnLogin = document.getElementById('btn-login-ui');
    const avatarImg = document.getElementById('user-avatar');
    
    if (currentUser) {
        let acc = accounts[currentUser];
        if (typeof acc === 'string') acc = { password: acc, avatar: null };
        
        uDisp.innerText = currentUser;
        if (acc.avatar) { avatarImg.src = acc.avatar; avatarImg.style.display = 'block'; } else { avatarImg.style.display = 'none'; }
        
        btnLogin.innerText = "Профиль";
        btnLogin.onclick = () => document.getElementById('profile-modal').style.display = 'block';
    } else {
        uDisp.innerText = "Гость"; avatarImg.style.display = 'none';
        btnLogin.innerText = "Войти";
        btnLogin.onclick = () => document.getElementById('auth-modal').style.display = 'block';
    }
}
document.querySelectorAll('.close-modal').forEach(btn => btn.onclick = () => document.querySelectorAll('.modal').forEach(m => m.style.display = 'none'));

let isRegister = false;
document.getElementById('auth-switch').onclick = () => {
    isRegister = !isRegister;
    document.getElementById('auth-title').innerText = isRegister ? "Регистрация" : "Вход";
    document.getElementById('auth-switch').innerText = isRegister ? "Есть аккаунт? Войти" : "Нет аккаунта? Регистрация";
};
document.getElementById('auth-submit').onclick = () => {
    const u = document.getElementById('auth-user').value.trim(), p = document.getElementById('auth-pass').value.trim();
    if (!u || !p) return showToast("Заполните поля!");
    if (isRegister) {
        if (accounts[u]) return showToast("Логин занят!");
        accounts[u] = { password: p, avatar: null }; 
        localStorage.setItem('scp_accounts', JSON.stringify(accounts));
        const guestSaves = JSON.parse(localStorage.getItem('saves_guest')) || [];
        if(guestSaves.length > 0) { localStorage.setItem(`saves_${u}`, JSON.stringify(guestSaves)); localStorage.removeItem('saves_guest'); }
        currentUser = u; showToast("Аккаунт создан!");
    } else {
        let acc = accounts[u];
        if (!acc) return showToast("Пользователь не найден!");
        if (typeof acc === 'string') acc = { password: acc, avatar: null };
        if (acc.password !== p) return showToast("Неверный пароль!");
        currentUser = u; showToast("Вы вошли!");
    }
    document.getElementById('auth-modal').style.display = 'none';
    updateUserUI();
};

document.getElementById('btn-change-nick').onclick = () => {
    const newNick = document.getElementById('new-nick').value.trim();
    const pass = document.getElementById('nick-pass').value.trim();
    if (!newNick || !pass) return showToast("Заполните поля!");
    let acc = accounts[currentUser]; if (typeof acc === 'string') acc = { password: acc, avatar: null };
    if (acc.password !== pass) return showToast("Неверный пароль!");
    if (accounts[newNick]) return showToast("Этот ник уже занят!");
    
    accounts[newNick] = acc; delete accounts[currentUser];
    localStorage.setItem('scp_accounts', JSON.stringify(accounts));
    const saves = localStorage.getItem(`saves_${currentUser}`);
    if (saves) { localStorage.setItem(`saves_${newNick}`, saves); localStorage.removeItem(`saves_${currentUser}`); }
    
    currentUser = newNick; updateUserUI();
    showToast("Ник изменен!"); document.getElementById('new-nick').value = ''; document.getElementById('nick-pass').value = '';
};

document.getElementById('btn-change-pass').onclick = () => {
    const oldP = document.getElementById('old-pass').value.trim();
    const newP = document.getElementById('new-pass').value.trim();
    if (!oldP || !newP) return showToast("Заполните поля!");
    let acc = accounts[currentUser]; if (typeof acc === 'string') acc = { password: acc, avatar: null };
    if (acc.password !== oldP) return showToast("Неверный старый пароль!");
    acc.password = newP; accounts[currentUser] = acc;
    localStorage.setItem('scp_accounts', JSON.stringify(accounts));
    showToast("Пароль изменен!"); document.getElementById('old-pass').value = ''; document.getElementById('new-pass').value = '';
};

document.getElementById('avatar-upload').onchange = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        let acc = accounts[currentUser]; if (typeof acc === 'string') acc = { password: acc, avatar: null };
        acc.avatar = ev.target.result; accounts[currentUser] = acc;
        localStorage.setItem('scp_accounts', JSON.stringify(accounts));
        updateUserUI(); showToast("Аватар обновлен!");
    };
    reader.readAsDataURL(file);
};

// --- СОХРАНЕНИЯ, СИДЫ, МОДЕРАЦИЯ ---
document.getElementById('btn-saves').onclick = () => { document.getElementById('saves-modal').style.display = 'block'; loadSavesList(); };
document.getElementById('save-new-btn').onclick = () => {
    document.getElementById('saves-modal').style.display = 'none';
    document.getElementById('project-name-input').value = `Проект ${new Date().toLocaleDateString()}`;
    document.getElementById('save-name-modal').style.display = 'block';
};

document.getElementById('confirm-save-btn').onclick = () => {
    const name = document.getElementById('project-name-input').value || "Без имени";
    const data = { name: name, date: new Date().toLocaleString(), rooms: customRoomsLibrary, mapLayers: {} };
    for (let i in layers) data.mapLayers[i] = layers[i].toJSON();
    data.pixels = pixelLayer.toJSON();

    let saves = JSON.parse(localStorage.getItem(currentUser ? `saves_${currentUser}` : 'saves_guest')) || [];
    saves.unshift(data); 
    if (saves.length > (currentUser ? 20 : 5)) saves.pop();
    localStorage.setItem(currentUser ? `saves_${currentUser}` : 'saves_guest', JSON.stringify(saves));
    
    document.getElementById('save-name-modal').style.display = 'none';
    showToast("Проект сохранен!"); loadSavesList();
};

function loadSavesList() {
    const list = document.getElementById('saves-list'); list.innerHTML = '';
    let saves = JSON.parse(localStorage.getItem(currentUser ? `saves_${currentUser}` : 'saves_guest')) || [];
    if (saves.length === 0) { list.innerHTML = '<div style="color:#aaa; text-align:center;">Нет сохранений</div>'; return; }
    saves.forEach((save, idx) => {
        const div = document.createElement('div');
        div.style.cssText = "display:flex; justify-content:space-between; align-items:center; background:#333; padding:5px; margin-bottom:5px; border-radius:4px; font-size:12px;";
        div.innerHTML = `<div><b>${save.name}</b><br><span style="color:#888; font-size:10px;">${save.date}</span></div>`;
        const btn = document.createElement('button'); btn.innerText = "Загрузить";
        btn.style.cssText = "width:auto; padding:2px 5px; font-size:10px; background:#4ae288; color:#111; border:none;";
        btn.onclick = () => {
            restoreMapData(save.mapLayers);
            pixelLayer.destroyChildren(); if(save.pixels) { const px = Konva.Node.create(save.pixels); px.getChildren().forEach(c => { c.remove(); pixelLayer.add(c); }); }
            pixelLayer.draw(); customRoomsLibrary = save.rooms || []; updateRoomLibraryUI();
            document.getElementById('saves-modal').style.display = 'none'; showToast("Загружено!");
        };
        div.appendChild(btn); list.appendChild(div);
    });
}

document.getElementById('btn-seeds').onclick = () => { document.getElementById('seeds-modal').style.display = 'block'; loadSeedsList(); };
document.getElementById('save-seed-btn').onclick = () => {
    const name = document.getElementById('seed-name').value;
    if (!name) return showToast("Введите имя сида!");
    if (bannedUsers.includes(currentUser)) return showToast("Вы забанены и не можете публиковать сиды!");
    
    const data = { name, author: currentUser || "Guest", rooms: customRoomsLibrary, mapLayers: {} };
    for (let i in layers) data.mapLayers[i] = layers[i].toJSON();
    let globalSeeds = JSON.parse(localStorage.getItem('global_seeds')) || [];
    globalSeeds.unshift(data); localStorage.setItem('global_seeds', JSON.stringify(globalSeeds));
    document.getElementById('seed-name').value = ''; showToast("Сид опубликован!"); loadSeedsList();
};
function loadSeedsList() {
    const list = document.getElementById('seeds-list'); list.innerHTML = '';
    let seeds = JSON.parse(localStorage.getItem('global_seeds')) || [];
    if (seeds.length === 0) { list.innerHTML = '<div style="color:#aaa; text-align:center;">Сидов пока нет</div>'; return; }
    seeds.forEach((seed) => {
        const div = document.createElement('div');
        div.style.cssText = "display:flex; justify-content:space-between; align-items:center; background:#333; padding:5px; margin-bottom:5px; border-radius:4px;";
        div.innerHTML = `<div><b>${seed.name}</b><br><span style="color:#888; font-size:10px;">Автор: ${seed.author}</span></div>`;
        
        const btnLoad = document.createElement('button'); btnLoad.innerText = "Загрузить";
        btnLoad.style.cssText = "width:auto; padding:2px 5px; font-size:10px; background:#ff9800; color:#111; border:none;";
        btnLoad.onclick = () => {
            restoreMapData(seed.mapLayers); customRoomsLibrary = seed.rooms || []; updateRoomLibraryUI();
            document.getElementById('seeds-modal').style.display = 'none'; showToast("Сид загружен!");
        };
        
        const btnBan = document.createElement('button'); btnBan.innerText = "🚫";
        btnBan.title = "Забанить автора (Локально)";
        btnBan.style.cssText = "width:auto; padding:2px 5px; font-size:10px; background:#f44336; color:white; border:none; margin-left:5px;";
        btnBan.onclick = () => {
            if(confirm(`Забанить ${seed.author}?`)) {
                bannedUsers.push(seed.author); localStorage.setItem('banned_users', JSON.stringify(bannedUsers));
                showToast(`${seed.author} забанен!`);
            }
        };
        
        const actionDiv = document.createElement('div'); actionDiv.append(btnLoad, btnBan);
        div.appendChild(actionDiv); list.appendChild(div);
    });
}

// --- ВОССТАНОВЛЕНИЕ И ЭКСПОРТ/ИМПОРТ JSON ---
function restoreMapData(mapLayers) {
    for (let i in layers) layers[i].destroyChildren();
    for (let i in mapLayers) {
        if (!layers[i]) createLayer(i);
        const loadedLayer = Konva.Node.create(mapLayers[i]);
        const children = loadedLayer.getChildren();
        children.forEach(c => {
            if (c.name() === 'custom_room') {
                const x = c.x(), y = c.y(), rot = c.rotation(), z = c.zIndex(), gridData = c.getAttr('gridData'), rName = c.getAttr('roomName'), rLbl = c.getAttr('roomLabel');
                const tX = c.getAttr('textX'), tY = c.getAttr('textY');
                const newRoom = createRoomFromTemplate({ grid: gridData }, x, y, rName, rLbl);
                if (tX !== undefined) newRoom.setAttr('textX', tX);
                if (tY !== undefined) newRoom.setAttr('textY', tY);
                newRoom.rotation(rot); newRoom.zIndex(z); layers[i].add(newRoom);
            } else {
                c.remove();
                if (c.name() === 'obj' || c.name() === 'ladder_icon') c.draggable(true);
                layers[i].add(c);
            }
        });
        layers[i].draw();
    }
    updateLayerVisibility();
}

document.getElementById('btn-export-json').onclick = () => {
    const saveData = { rooms: customRoomsLibrary, mapLayers: {}, pixels: pixelLayer.toJSON() };
    for (let i in layers) saveData.mapLayers[i] = layers[i].toJSON();
    const blob = new Blob([JSON.stringify(saveData)], { type: "application/json" });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = "SCP_Map_Project.json"; a.click();
    showToast("Файл скачан!");
};

document.getElementById('import-json').onchange = (e) => {
    const file = e.target.files[0]; if(!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (data.rooms) { customRoomsLibrary = data.rooms; updateRoomLibraryUI(); }
            if (data.mapLayers) { restoreMapData(data.mapLayers); }
            if (data.pixels) { pixelLayer.destroyChildren(); const px = Konva.Node.create(data.pixels); px.getChildren().forEach(c => { c.remove(); pixelLayer.add(c); }); pixelLayer.draw(); }
            showToast("Проект загружен из файла!");
        } catch(err) { showToast("Ошибка файла!"); }
    };
    reader.readAsText(file); e.target.value = '';
};

document.getElementById('undo-btn').onclick = () => {
    if (history.length > 0) { const prevState = JSON.parse(history.pop()); restoreMapData(prevState); showToast("Отменено"); }
};
function saveHistory() { if (history.length > 20) history.shift(); const state = {}; for (let i in layers) state[i] = layers[i].toJSON(); history.push(JSON.stringify(state)); }

stage.on('wheel', (e) => {
    e.evt.preventDefault();
    const scaleBy = 1.05, oldScale = stage.scaleX(), pointer = stage.getPointerPosition();
    const mousePointTo = { x: (pointer.x - stage.x()) / oldScale, y: (pointer.y - stage.y()) / oldScale };
    const newScale = e.evt.deltaY > 0 ? oldScale / scaleBy : oldScale * scaleBy;
    stage.scale({ x: newScale, y: newScale });
    stage.position({ x: pointer.x - mousePointTo.x * newScale, y: pointer.y - mousePointTo.y * newScale });
});

document.getElementById('mob-zoom-in').onclick = () => { const oldScale = stage.scaleX(); const newScale = oldScale * 1.2; stage.scale({ x: newScale, y: newScale }); stage.draw(); };
document.getElementById('mob-zoom-out').onclick = () => { const oldScale = stage.scaleX(); const newScale = oldScale / 1.2; stage.scale({ x: newScale, y: newScale }); stage.draw(); };

updateUserUI();
updateRoomLibraryUI();
document.getElementById('toggle-snap').onchange = (e) => snapRooms = e.target.checked;
document.getElementById('toggle-snap-doors').onchange = (e) => snapDoors = e.target.checked;
document.getElementById('toggle-snap-obj').onchange = (e) => snapObjects = e.target.checked;
document.getElementById('toggle-grid').onchange = (e) => { gridLayer.visible(e.target.checked); gridLayer.draw(); };
document.getElementById('theme-select').onchange = (e) => document.body.className = e.target.value;
document.getElementById('btn-export').onclick = () => { const dataURL = stage.toDataURL({ pixelRatio: 2 }); const link = document.createElement('a'); link.download = `scp_map.png`; link.href = dataURL; link.click(); };