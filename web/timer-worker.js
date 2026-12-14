let id = 0;
onmessage = e => { clearTimeout(id); id = setTimeout(() => postMessage(0), e.data); };
