const params = new URLSearchParams(location.search);
document.title = params.get('name') || 'Картинка';
document.getElementById('img').src = `/file/${params.get('id')}`;
