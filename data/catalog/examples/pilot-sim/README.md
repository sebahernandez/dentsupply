# Catálogos de proveedor simulados (ensayo del piloto)

**Todo el contenido de esta carpeta es ficticio** y existe solo para ensayar de
punta a punta el pipeline de catálogo antes de recibir los archivos reales del
piloto. Ninguna marca, producto, precio ni stock corresponde a la realidad:

- Marcas inventadas: SimDent, Simlab Dental, Anesim, Restosim, Protesim.
- Códigos de barras (GTIN) del rango de circulación restringida de GS1
  (prefijos 020–029), con dígito verificador válido: nunca identifican un
  producto comercial real.
- URLs en `https://<proveedor>.example.test/...` (dominio reservado, no existe).
- Precios en CLP redondos e inventados.

No uses estos archivos en producción ni los mezcles con datos reales.

## Archivos

| Archivo                      | Qué es                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `brands.json`                | Diccionario de marcas ficticias con alias y errores de escritura que usan los CSV                               |
| `proveedor-sim-norte.csv`    | Proveedor "limpio": coma, columnas de la plantilla, ~19 productos, casi todos con EAN                           |
| `proveedor-sim-sur.csv`      | Proveedor con otro formato: `;`, UTF-8 con BOM, encabezados propios, precios sin IVA                            |
| `proveedor-sim-sur.map.json` | Mapa de los encabezados de `sur` a los campos de la plantilla                                                   |
| `proveedor-sim-centro.csv`   | Proveedor con datos incompletos: sin marca, sin EAN, sin precio, stock en texto y una fila sin `codigo_interno` |

## Escenarios que ejercita cada archivo

**Norte** (`incluye_iva` = Sí, stock numérico): caso base. Solo
`SN-0010` no trae EAN. Los títulos con coma decimal (`1,8 ml`) van entre
comillas, lo que prueba el parser CSV.

**Sur**:

- Precios netos (`IVA` = No), es decir `priceIncludesTax: false`.
- Precios escritos a la chilena: `$11.750`, `11.750`. Estos pasan **sin
  limpiar** y quedan como `AMBIGUOUS_PRICE` (precio por consultar + cola de
  revisión). Los demás precios son enteros planos.
- Errores de marca: `Sim Dent`, `SIMDENT`, `Simdent`, `Resto Sim`, `Simlab`,
  `Anestezim`. `brands.json` los resuelve por alias o por coincidencia sin
  distinguir mayúsculas. Un texto que no coincida con nada queda "sin
  normalizar" y no se adivina.
- Cajas de 50 guantes frente a las de 100 de los otros proveedores, y una caja
  de 100 carpules frente a las de 50.
- Títulos ambiguos: `SS-0007` (Nano sin tono) y `SS-0016` (guantes sin talla).

**Centro**:

- Filas sin marca (`SC-0002`, `SC-0009`), sin EAN, sin precio (`SC-0004`,
  `SC-0008`) y con `incluye_iva` vacío (`SC-0005`).
- Stock en texto: `Disponible`, `Sin stock`, `Bajo pedido`.
- Una fila sin `codigo_interno` (la de SimDent Flow A3, que sería `SC-0006`):
  la importación la guarda como `INVALID`.
- Títulos ambiguos: `SC-0012` (guantes sin talla) y `SC-0013` (Composit sin tono).

## Mezcla de productos

Los mismos productos aparecen en 2–3 proveedores, a veces con otro tamaño de
caja y con precios distintos, para que la comparación tenga sentido:

- Resinas compuestas (tonos A1/A2/A3/A3.5, jeringa 4 g y algunas en compules):
  SimDent Flow, SimDent Nano, Restosim Composit.
- Anestesia local: Anesim Lidosim 2 % (carpules 1,8 ml) y Articasim 4 %.
- Guantes de nitrilo Protesim tallas S/M/L (caja de 100 o de 50).
- Adhesivo Simlab Bond Universal e ionómero de vidrio Simlab Ionofix.

## Cómo ejecutarlo

Desde la raíz del repositorio, con `DATABASE_URL` configurada (solo la
importación la necesita; la conversión no).

```sh
SIM=data/catalog/examples/pilot-sim
OUT=data/imports/pilot-sim   # carpeta no versionada; cualquier ruta sirve

# 1) Convertir los CSV al formato FILE_IMPORT
pnpm --filter @dentsupply/catalog cli convert-csv --file $SIM/proveedor-sim-norte.csv  --out $OUT/norte.json
pnpm --filter @dentsupply/catalog cli convert-csv --file $SIM/proveedor-sim-sur.csv    --out $OUT/sur.json --map $SIM/proveedor-sim-sur.map.json
pnpm --filter @dentsupply/catalog cli convert-csv --file $SIM/proveedor-sim-centro.csv --out $OUT/centro.json

# 2) Cargar las marcas ficticias (agrega, no reemplaza, las marcas existentes)
pnpm --filter @dentsupply/catalog cli load-brands --file $SIM/brands.json

# 3) Registrar una fuente por proveedor e importar
pnpm --filter @dentsupply/catalog cli register-source --supplier-name "Proveedor Sim Norte" --supplier-kind EXTERNAL --source-name "Archivo"
pnpm --filter @dentsupply/catalog cli run-sync --source <sourceId> --file $OUT/norte.json
```

Repite el paso 3 para `sur` y `centro`. Estos proveedores son ficticios: usa una
base de desarrollo y bórrala o recréala después del ensayo.
