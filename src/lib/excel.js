// Baja un Excel con una o varias hojas: hojas = [{ nombre, filas: [{Columna: valor}] }].
// `xlsx` se descarga solo al usarlo, para no cargarle peso a la app.
export async function descargarExcel(archivo, hojas) {
  const XLSX = await import('xlsx');
  const libro = XLSX.utils.book_new();
  for (const { nombre, filas } of hojas) {
    const hoja = XLSX.utils.json_to_sheet(filas.length ? filas : [{ Aviso: 'Sin registros' }]);
    const columnas = Object.keys(filas[0] || { Aviso: '' });
    hoja['!cols'] = columnas.map((c) => ({
      wch: Math.min(45, Math.max(c.length, ...filas.slice(0, 200).map((f) => String(f[c] ?? '').length)) + 2)
    }));
    XLSX.utils.book_append_sheet(libro, hoja, nombre.slice(0, 31));
  }
  const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' });
  const url = URL.createObjectURL(
    new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = archivo + '.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
