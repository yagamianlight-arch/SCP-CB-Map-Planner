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

let activeRoom = null; 
let editingRoomInstance = null; 
let editingLibraryIndex = null; 
const tooltip = document.getElementById('room-tooltip');

// Списки объектов
const SCP_LIST = [{ id: '173', name: 'SCP-173', icon: '💀' }, { id: '106', name: 'SCP-106', icon: '🕷️' }];
const ITEM_LIST = [{ id: 'key1', name: 'Карта 1 ур.', icon: '🟨' }, { id: 'medkit', name: 'Аптечка', icon: '💊' }];
const SPECIAL_LIST = [{ id: 'tesla', name: 'Tesla Gate', icon: '⚡' }, { id: 'check', name: 'Checkpoint', icon: '🛑' }, { id: 'decon', name: 'Деконтаминация', icon: '☣️' }];

// --- ИНИЦИАЛИЗАЦИЯ СЦЕНЫ ---
const stage = new Konva.Stage({ container: 'canvas-container', width: container.offsetWidth, height: container.offsetHeight, draggable: true });
const gridLayer = new Konva.Layer({ listening: false });
stage.add(gridLayer);

function getActiveLayer() { return layers[currentLayerIndex]; }

function createLayer(index) {
    const layer = new Konva.Layer();
    stage.add(layer);
    layers[index] = layer;
    return layer;
}
createLayer(0); 

function drawGrid() {
    gridLayer.destroyChildren();
    const gW = container.offsetWidth * 3, gH = container.offsetHeight * 3;
    // Увеличили контраст и толщину для мобилок
    for (let x = 0; x < gW; x += GRID_SIZE) gridLayer.add(new Konva.Line({ points: [x, 0, x, gH], stroke: '#555', strokeWidth: 1.5 }));
    for (let y = 0; y < gH; y += GRID_SIZE) gridLayer.add(new Konva.Line({ points: [0, y, gW, y], stroke: '#555', strokeWidth: 1.5 }));
    gridLayer.draw();
}
drawGrid();

// Перерисовка сетки при изменении размера экрана (поворот телефона)
window.addEventListener('resize', () => {
    stage.width(container.offsetWidth);
    stage.height(container.offsetHeight);
    drawGrid();
});

function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.innerText = msg; toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2000);
}

// --- СИСТЕМА СЛОЕВ ---
function updateLayerVisibility() {
    document.getElementById('current-layer-display').innerText = `Этаж: ${currentLayerIndex}`;
    const sortedIndices = Object.keys(layers).map(Number).sort((a, b) => a - b);
    
    sortedIndices.forEach(idx => {
        const layer = layers[idx];
        const diff = currentLayerIndex - idx;
        if (diff === 0) { layer.opacity(1); layer.listening(true); }
        else if (diff === 1) { layer.opacity(0.2); layer.listening(false); }
        else { layer.opacity(0); layer.listening(false); }
    });
}

document.getElementById('layer-up').onclick = () => { currentLayerIndex++; if (!layers[currentLayerIndex]) createLayer(currentLayerIndex); updateLayerVisibility(); };
document.getElementById('layer-down').onclick = () => { currentLayerIndex--; if (!layers[currentLayerIndex]) createLayer(currentLayerIndex); updateLayerVisibility(); };
updateLayerVisibility();

// --- УМНЫЙ АВТОСНЕП (МАГНИТ ДВЕРЕЙ) ---
function getDoorsAbsolute(room) {
    const doors = [];
    const gridData = room.getAttr('gridData');
    if (!gridData) return doors;
    const transform = room.getAbsoluteTransform().copy();
    const scale = 4; 

    for (let i = 0; i < 2500; i++) {
        const val = gridData[i];
        if (val === 3 || val === 4 || val === 5) {
            const r = Math.floor(i / 50), c = i % 50;
            const localX = c * scale + 2; const localY = r * scale + 2;
            const absPt = transform.point({ x: localX, y: localY });
            doors.push({ x: absPt.x, y: absPt.y });
        }
    }
    return doors;
}

function snapToDoors(draggedRoom) {
    if (!snapDoors) return false;
    const draggedDoors = getDoorsAbsolute(draggedRoom);
    if (draggedDoors.length === 0) return false;

    const activeLayer = getActiveLayer();
    const allRooms = activeLayer.find('.custom_room').filter(r => r !== draggedRoom);
    
    let bestDelta = null;
    let minDist = 12; 

    allRooms.forEach(room => {
        const roomDoors = getDoorsAbsolute(room);
        draggedDoors.forEach(d1 => {
            roomDoors.forEach(d2 => {
                const dist = Math.sqrt(Math.pow(d1.x - d2.x, 2) + Math.pow(d1.y - d2.y, 2));
                if (dist < minDist) { minDist = dist; bestDelta = { x: d2.x - d1.x, y: d2.y - d1.y }; }
            });
        });
    });

    if (bestDelta) {
        draggedRoom.x(draggedRoom.x() + bestDelta.x);
        draggedRoom.y(draggedRoom.y() + bestDelta.y);
        return true; 
    }
    return false;
}

// --- РЕДАКТОР КОМНАТ 50x50 ---
const modal = document.getElementById('room-editor-modal');
let edStage, edLayer;
let edGrid = Array(2500).fill(0); 
let edBrush = 1;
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
        edGrid = Array(2500).fill(0);
        document.getElementById('room-name-input').value = `Новая комната`;
    }
    
    if (edStage) edStage.destroy();
    
    edStage = new Konva.Stage({ container: 'editor-canvas-container', width: 600, height: 600 });
    const edBgLayer = new Konva.Layer();
    edLayer = new Konva.Layer();
    edStage.add(edBgLayer);
    edStage.add(edLayer);
    
    edBgLayer.add(new Konva.Rect({ x: 0, y: 0, width: 600, height: 600, fill: '#111' }));
    for (let i = 0; i <= 50; i++) {
        edBgLayer.add(new Konva.Line({ points: [i * ED_CELL_SIZE, 0, i * ED_CELL_SIZE, 600], stroke: '#333', strokeWidth: 1 }));
        edBgLayer.add(new Konva.Line({ points: [0, i * ED_CELL_SIZE, 600, i * ED_CELL_SIZE], stroke: '#333', strokeWidth: 1 }));
    }
    
    for (let i = 0; i < 2500; i++) {
        if (edGrid[i] !== 0) {
            const r = Math.floor(i / 50), c = i % 50;
            let color = '#666';
            if (edGrid[i] === 2) color = '#333';
            if (edGrid[i] === 3) color = '#f44336';
            if (edGrid[i] === 5) color = '#4caf50';
            if (edGrid[i] === 6) color = '#00bcd4';
            edLayer.add(new Konva.Rect({ x: c * ED_CELL_SIZE, y: r * ED_CELL_SIZE, width: ED_CELL_SIZE, height: ED_CELL_SIZE, fill: color }));
        }
    }
    edLayer.draw();

    document.getElementById('editor-zoom').value = 4;
    document.getElementById('zoom-val').innerText = "1x";
    edStage.scale({ x: 1, y: 1 });
    edStage.position({ x: 0, y: 0 });

    let isDrawing = false;
    edStage.on('mousedown touchstart', (e) => { isDrawing = true; drawPixel(); });
    edStage.on('mousemove touchmove', () => { if (isDrawing) drawPixel(); });
    edStage.on('mouseup touchend', () => isDrawing = false);

    let isDragging = false, lastPos = null;
    edStage.on('mousedown', (e) => { if (e.evt.button === 2) { isDragging = true; lastPos = edStage.getPointerPosition(); } });
    edStage.on('mousemove', () => {
        if (isDragging) {
            const pos = edStage.getPointerPosition();
            edStage.x(edStage.x() + (pos.x - lastPos.x)); edStage.y(edStage.y() + (pos.y - lastPos.y));
            edStage.draw(); lastPos = pos;
        }
    });
    edStage.on('mouseup', () => isDragging = false);
    edStage.container().addEventListener('contextmenu', (e) => e.preventDefault());
}

function drawPixel() {
    const pos = edStage.getRelativePointerPosition();
    if(!pos) return;
    const c = Math.floor(pos.x / ED_CELL_SIZE), r = Math.floor(pos.y / ED_CELL_SIZE);
    if (c < 0 || c >= 50 || r < 0 || r >= 50) return;
    
    const idx = r * 50 + c;
    if (edGrid[idx] === edBrush) return; 
    edGrid[idx] = edBrush;
    
    let color = '#666';
    if (edBrush === 0) color = '#111'; 
    if (edBrush === 2) color = '#333';
    if (edBrush === 3) color = '#f44336';
    if (edBrush === 5) color = '#4caf50';
    if (edBrush === 6) color = '#00bcd4';
    
    edLayer.add(new Konva.Rect({ x: c * ED_CELL_SIZE, y: r * ED_CELL_SIZE, width: ED_CELL_SIZE, height: ED_CELL_SIZE, fill: color }));
    edLayer.draw();
}

document.getElementById('editor-zoom').oninput = (e) => {
    if (!edStage) return;
    const scale = parseFloat(e.target.value) / 4; 
    document.getElementById('zoom-val').innerText = scale + "x";
    edStage.scale({ x: scale, y: scale });
    const center = { x: 300, y: 300 };
    const mousePointTo = { x: (center.x - edStage.x()) / edStage.scaleX(), y: (center.y - edStage.y()) / edStage.scaleY() };
    edStage.position({ x: center.x - mousePointTo.x * scale, y: center.y - mousePointTo.y * scale });
    edStage.draw();
};

document.querySelectorAll('.brush-btn').forEach(btn => {
    btn.onclick = () => {
        document.querySelectorAll('.brush-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active'); edBrush = parseInt(btn.dataset.brush);
    };
});

document.getElementById('btn-custom-room').onclick = () => { editingRoomInstance = null; editingLibraryIndex = null; initEditor(); };
document.getElementById('close-room-btn').onclick = () => { modal.style.display = 'none'; editingRoomInstance = null; editingLibraryIndex = null; };

document.getElementById('save-room-btn').onclick = () => {
    const name = document.getElementById('room-name-input').value || 'Без названия';
    if (editingLibraryIndex !== null) {
        customRoomsLibrary[editingLibraryIndex].name = name;
        customRoomsLibrary[editingLibraryIndex].grid = [...edGrid];
        showToast(`Шаблон "${name}" обновлен!`);
        editingLibraryIndex = null;
    } else if (editingRoomInstance) {
        saveHistory();
        const oldX = editingRoomInstance.x(), oldY = editingRoomInstance.y(), oldRot = editingRoomInstance.rotation();
        editingRoomInstance.destroy(); 
        const newRoom = createRoomFromTemplate({ grid: [...edGrid] }, oldX, oldY, name);
        newRoom.rotation(oldRot);
        getActiveLayer().add(newRoom);
        getActiveLayer().draw();
        editingRoomInstance = null;
        showToast(`Комната обновлена!`);
    } else {
        customRoomsLibrary.push({ name: name, grid: [...edGrid] });
        showToast(`Добавлено в библиотеку!`);
    }
    updateRoomLibraryUI();
    modal.style.display = 'none';
};

// --- БИБЛИОТЕКА КОМНАТ ---
function updateRoomLibraryUI() {
    const lib = document.getElementById('room-library');
    lib.innerHTML = '';
    if (customRoomsLibrary.length === 0) {
        lib.innerHTML = '<div style="color:#888; font-size:12px; text-align:center;">Пока пусто...</div>';
        return;
    }

    customRoomsLibrary.forEach((room, index) => {
        const itemDiv = document.createElement('div');
        itemDiv.className = 'lib-item';
        
        const nameSpan = document.createElement('span');
        nameSpan.className = 'lib-name'; nameSpan.innerText = room.name; nameSpan.title = room.name;
        
        const actions = document.createElement('div');
        actions.className = 'lib-actions';

        const btnChoose = document.createElement('button');
        btnChoose.innerText = '📍'; btnChoose.title = "Выбрать";
        btnChoose.onclick = () => { currentTool = 'place_room'; selectedItem = room; showToast(`Выбрана: ${room.name}`); };

        const btnEdit = document.createElement('button');
        btnEdit.innerText = '✏️'; btnEdit.title = "Изменить";
        btnEdit.onclick = () => { editingLibraryIndex = index; editingRoomInstance = null; initEditor(); };

        const btnDelete = document.createElement('button');
        btnDelete.innerText = '🗑️'; btnDelete.title = "Удалить";
        btnDelete.onclick = () => { if(confirm(`Удалить "${room.name}"?`)) { customRoomsLibrary.splice(index, 1); updateRoomLibraryUI(); } };

        const btnExport = document.createElement('button');
        btnExport.innerText = '📤'; btnExport.title = "Скачать JSON";
        btnExport.onclick = () => {
            const blob = new Blob([JSON.stringify({ name: room.name, grid: room.grid })], { type: "application/json" });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${room.name}.json`; a.click();
        };

        actions.append(btnChoose, btnEdit, btnDelete, btnExport);
        itemDiv.append(nameSpan, actions);
        lib.appendChild(itemDiv);
    });
}

// --- ИМПОРТ КОМНАТЫ ИЗ JSON ---
document.getElementById('btn-import-room').onclick = () => { document.getElementById('import-room-json').click(); };
document.getElementById('import-room-json').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (data.name && data.grid && Array.isArray(data.grid) && data.grid.length === 2500) {
                customRoomsLibrary.push({ name: data.name, grid: data.grid });
                updateRoomLibraryUI();
                showToast(`Комната "${data.name}" добавлена!`);
            } else { showToast("Ошибка: неверный формат!"); }
        } catch (err) { showToast("Ошибка чтения JSON!"); }
    };
    reader.readAsText(file);
    e.target.value = ''; 
};

// --- СОЗДАНИЕ КОМНАТЫ НА КАРТЕ ---
function createRoomFromTemplate(template, x, y, customName = "Комната") {
    const group = new Konva.Group({ x: x, y: y, draggable: true, name: 'custom_room', offsetX: 100, offsetY: 100 });
    const scale = 4; 
    
    group.setAttr('gridData', [...template.grid]);
    group.setAttr('roomName', customName);
    
    for (let i = 0; i < 2500; i++) {
        const val = template.grid[i];
        if (val === 0 || val === undefined) continue;
        const r = Math.floor(i / 50), c = i % 50;
        let color = '#666';
        if (val === 2) color = '#222';
        if (val === 3) color = '#f44336';
        if (val === 5) color = '#4caf50';
        if (val === 6) color = '#00bcd4';
        group.add(new Konva.Rect({ x: c * scale, y: r * scale, width: scale, height: scale, fill: color }));
    }

    group.on('mouseenter', () => {
        tooltip.style.display = 'block';
        stage.on('mousemove.tooltip', () => {
            const pos = stage.getPointerPosition();
            tooltip.style.left = (pos.x + 15) + 'px'; tooltip.style.top = (pos.y + 15) + 'px';
        });
    });
    group.on('mouseleave', () => { tooltip.style.display = 'none'; stage.off('mousemove.tooltip'); });
    
    group.on('click tap', (e) => {
        e.cancelBubble = true;
        if (activeRoom) activeRoom.strokeEnabled(false); 
        activeRoom = group;
        activeRoom.strokeEnabled(true); activeRoom.stroke('cyan'); activeRoom.strokeWidth(4);
        
        // Показываем мобильную панель при выборе
        document.getElementById('mobile-controls').style.display = 'flex';
        getActiveLayer().draw();
    });

    group.on('contextmenu', (e) => { e.evt.preventDefault(); group.rotation((group.rotation() + 90) % 360); getActiveLayer().draw(); });
    
    group.on('dragstart', () => { saveHistory(); });
    group.on('dragend', () => {
        let snapped = snapToDoors(group);
        if (!snapped && snapRooms) {
            let topLeftX = group.x() - 100; let topLeftY = group.y() - 100;
            topLeftX = Math.round(topLeftX / 4) * 4; topLeftY = Math.round(topLeftY / 4) * 4;
            group.x(topLeftX + 100); group.y(topLeftY + 100);
        }
        getActiveLayer().draw();
    });

    return group;
}

// --- ГОРЯЧИЕ КЛАВИШИ ---
window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return; 
    if (e.ctrlKey && e.key.toLowerCase() === 'z') document.getElementById('undo-btn').click();
    if (e.key.toLowerCase() === 'e' || e.key.toLowerCase() === 'у') {
        if (activeRoom) {
            document.getElementById('settings-room-name').innerText = activeRoom.getAttr('roomName');
            document.getElementById('room-settings-modal').style.display = 'block';
        }
    }
});

// --- МЕНЮ НАСТРОЕК ---
document.getElementById('set-close').onclick = () => { document.getElementById('room-settings-modal').style.display = 'none'; };
document.getElementById('set-select').onclick = () => {
    if (activeRoom) {
        stage.position({ x: container.offsetWidth/2 - activeRoom.x()*stage.scaleX(), y: container.offsetHeight/2 - activeRoom.y()*stage.scaleY() });
        stage.draw(); document.getElementById('room-settings-modal').style.display = 'none';
    }
};
document.getElementById('set-delete').onclick = () => {
    if (activeRoom) {
        saveHistory(); activeRoom.destroy(); activeRoom = null; getActiveLayer().draw();
        document.getElementById('room-settings-modal').style.display = 'none'; document.getElementById('mobile-controls').style.display = 'none';
        showToast("Удалено");
    }
};
document.getElementById('set-edit').onclick = () => {
    if (activeRoom) {
        editingRoomInstance = activeRoom; editingLibraryIndex = null;
        document.getElementById('room-settings-modal').style.display = 'none'; initEditor(); 
    }
};

// --- МОБИЛЬНОЕ УПРАВЛЕНИЕ ---
document.getElementById('mob-rotate').onclick = () => {
    if (activeRoom) { saveHistory(); activeRoom.rotation((activeRoom.rotation() + 90) % 360); getActiveLayer().draw(); }
};

document.getElementById('mob-delete').onclick = () => {
    if (activeRoom) {
        saveHistory(); activeRoom.destroy(); activeRoom = null;
        document.getElementById('mobile-controls').style.display = 'none'; getActiveLayer().draw();
    }
};

document.getElementById('mob-settings').onclick = () => {
    if (activeRoom) {
        document.getElementById('settings-room-name').innerText = activeRoom.getAttr('roomName');
        document.getElementById('room-settings-modal').style.display = 'block';
    }
};

document.getElementById('mob-zoom-in').onclick = () => {
    const oldScale = stage.scaleX(); const newScale = oldScale * 1.2;
    stage.scale({ x: newScale, y: newScale }); stage.draw();
};
document.getElementById('mob-zoom-out').onclick = () => {
    const oldScale = stage.scaleX(); const newScale = oldScale / 1.2;
    stage.scale({ x: newScale, y: newScale }); stage.draw();
};

// --- ОСТАЛЬНЫЕ ИНСТРУМЕНТЫ ---
const selPanel = document.getElementById('selection-panel');
const selItems = document.getElementById('sel-items');

function openSelectionPanel(title, items) {
    document.getElementById('sel-title').innerText = title;
    selItems.innerHTML = ''; selPanel.style.display = 'block';
    items.forEach(item => {
        const div = document.createElement('div'); div.className = 'sel-item';
        div.innerHTML = `${item.icon || ''} ${item.name}`;
        div.onclick = () => {
            document.querySelectorAll('.sel-item').forEach(el => el.classList.remove('active'));
            div.classList.add('active'); selectedItem = item;
        };
        selItems.appendChild(div);
    });
}

document.getElementById('btn-scp').onclick = () => { currentTool = 'scp'; openSelectionPanel("SCP", SCP_LIST); };
document.getElementById('btn-item').onclick = () => { currentTool = 'item'; openSelectionPanel("Предметы", ITEM_LIST); };
document.getElementById('btn-special').onclick = () => { currentTool = 'special'; openSelectionPanel("Спец. объекты", SPECIAL_LIST); };
document.getElementById('btn-ladder').onclick = () => { currentTool = 'ladder'; selPanel.style.display = 'none'; showToast("Кликни на карту."); };
document.getElementById('btn-eraser').onclick = () => { currentTool = 'eraser'; selPanel.style.display = 'none'; };

stage.on('click tap', function (e) {
    if (currentTool === 'none') return;
    const activeLayer = getActiveLayer();

    if (currentTool === 'eraser') {
        let target = e.target;
        while (target && target.name() !== 'custom_room' && target.name() !== 'obj' && target.name() !== 'ladder_icon' && target !== activeLayer) { target = target.getParent(); }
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
        saveHistory();
        let placeX = Math.round(pos.x / 4) * 4; let placeY = Math.round(pos.y / 4) * 4;
        const newRoom = createRoomFromTemplate(selectedItem, placeX, placeY, selectedItem.name);
        activeLayer.add(newRoom); activeLayer.draw();
        return;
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

stage.on('click', (e) => {
    if (e.target === stage || e.target.getParent() === gridLayer) {
        if (activeRoom) { activeRoom.strokeEnabled(false); activeRoom = null; getActiveLayer().draw(); }
        tooltip.style.display = 'none';
        document.getElementById('mobile-controls').style.display = 'none';
    }
});

// --- СОХРАНЕНИЕ / ЗАГРУЗКА ---
document.getElementById('undo-btn').onclick = () => {
    if (history.length > 0) {
        const prevState = JSON.parse(history.pop()); 
        for (let i in layers) layers[i].destroyChildren(); 
        for (let i in prevState) {
            if (!layers[i]) createLayer(i);
            const loaded = Konva.Node.create(prevState[i]);
            loaded.getChildren().forEach(c => { c.remove(); if (c.name() === 'custom_room' || c.name() === 'obj') c.draggable(true); layers[i].add(c); });
        }
        updateLayerVisibility(); showToast("Отменено");
    }
};

function saveHistory() {
    if (history.length > 20) history.shift();
    const state = {};
    for (let i in layers) state[i] = layers[i].toJSON();
    history.push(JSON.stringify(state));
}

document.getElementById('toggle-grid').onchange = (e) => { gridLayer.visible(e.target.checked); gridLayer.draw(); };
document.getElementById('toggle-snap').onchange = (e) => { snapRooms = e.target.checked; };
document.getElementById('toggle-snap-doors').onchange = (e) => { snapDoors = e.target.checked; };
document.getElementById('toggle-snap-obj').onchange = (e) => { snapObjects = e.target.checked; };
document.getElementById('theme-select').onchange = (e) => { document.body.className = e.target.value; };

document.getElementById('btn-save').onclick = () => {
    const saveData = { rooms: customRoomsLibrary, mapLayers: {} };
    for (let i in layers) saveData.mapLayers[i] = layers[i].toJSON();
    localStorage.setItem('scpMapSavePro', JSON.stringify(saveData));
    showToast('Сохранено в браузере!');
};

document.getElementById('btn-export-json').onclick = () => {
    const saveData = { rooms: customRoomsLibrary, mapLayers: {} };
    for (let i in layers) saveData.mapLayers[i] = layers[i].toJSON();
    const blob = new Blob([JSON.stringify(saveData)], { type: "application/json" });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = "SCP_Map_Project.json"; a.click();
};

document.getElementById('import-json').onchange = (e) => {
    const file = e.target.files[0]; if(!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (data.rooms) { customRoomsLibrary = data.rooms; updateRoomLibraryUI(); }
            if (data.mapLayers) {
                for (let i in layers) layers[i].destroyChildren();
                for (let i in data.mapLayers) {
    if (!layers[i]) createLayer(i);
    const loadedLayer = Konva.Node.create(data.mapLayers[i]);
    
    loadedLayer.getChildren().forEach(c => {
        c.remove(); // Отвязываем от временного слоя
        
        // Если это комната, заново "включаем" для неё магнит
        if (c.name() === 'custom_room') {
            c.draggable(true); // Разрешаем двигать
            
            c.off('dragend'); // Убираем старые обработчики, если есть
            c.on('dragend', function() {
                let snapped = snapToDoors(this); // Пробуем примагнитить к двери
                if (!snapped && snapRooms) { // Если нет, то к сетке 4px
                    let topLeftX = this.x() - 100; 
                    let topLeftY = this.y() - 100;
                    topLeftX = Math.round(topLeftX / 4) * 4;
                    topLeftY = Math.round(topLeftY / 4) * 4;
                    this.x(topLeftX + 100); 
                    this.y(topLeftY + 100);
                }
                getActiveLayer().draw(); // Перерисовываем слой
            });
        }
        
        layers[i].add(c); // Добавляем на нужный слой
    });
    layers[i].draw();
}
                updateLayerVisibility();
            }
            showToast("Проект загружен!");
        } catch(err) { showToast("Ошибка файла!"); }
    };
    reader.readAsText(file);
};

document.getElementById('btn-clear').onclick = () => {
    if (confirm('Очистить ТЕКУЩИЙ этаж?')) { getActiveLayer().destroyChildren(); activeRoom = null; getActiveLayer().draw(); }
};

stage.on('wheel', (e) => {
    e.evt.preventDefault();
    const scaleBy = 1.05, oldScale = stage.scaleX(), pointer = stage.getPointerPosition();
    const mousePointTo = { x: (pointer.x - stage.x()) / oldScale, y: (pointer.y - stage.y()) / oldScale };
    const newScale = e.evt.deltaY > 0 ? oldScale / scaleBy : oldScale * scaleBy;
    stage.scale({ x: newScale, y: newScale });
    stage.position({ x: pointer.x - mousePointTo.x * newScale, y: pointer.y - mousePointTo.y * newScale });
});

updateRoomLibraryUI();