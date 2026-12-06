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

## Borrador del catálogo canónico (`canonical.json`)

Catálogo canónico de los proveedores simulados, armado a partir de sus tres
archivos y aprobado por el staff el 06-12-2026 (HU-026). Se carga con:

```sh
pnpm --filter @dentsupply/catalog cli load-canonical --file data/catalog/examples/pilot-sim/canonical.json
```

### Criterios usados

- **Una variante = una identidad clínica.** El tamaño del envase no crea
  variantes: la caja de 50 y la de 100 de un mismo producto son la misma
  variante y llevan ambos GTIN (Lidosim, guantes Protesim).
- **Jeringa y compule son variantes distintas** (atributo `presentation`):
  el contenido por unidad es diferente y compararlas por precio unitario sería
  incorrecto. El contenido de un compule no aparece en ningún archivo, así que
  esas variantes no lo declaran.
- **Los identificadores salen solo de lo que declaran los proveedores.** Dos
  GTIN tienen una sola fuente: Restosim Composit A3 (`0210000000195`, solo
  sur) y SimDent Nano A3.5 (`0210000000089`, solo norte).
- **El vasoconstrictor de la anestesia no se modela.** Ninguna publicación
  simulada es "sin epinefrina"; en el catálogo real hay que agregarlo como
  atributo antes de que exista una variante sin vasoconstrictor.

### Resultado del matching (53 publicaciones válidas)

| Resultado                 | Filas | Detalle                                                                  |
| ------------------------- | ----: | ------------------------------------------------------------------------ |
| EXACT por GTIN            |    45 | Incluye SC-0002, que no trae marca                                       |
| EXACT por atributos       |     3 | SN-0010, SC-0003, SC-0007 (sin GTIN; marca, línea y atributos completos) |
| Revisión por empate (TIE) |     4 | SS-0007, SC-0013 (sin tono); SS-0016, SC-0012 (sin talla)                |
| Sin clasificar            |     1 | SC-0009: sin marca ni GTIN                                               |

La fila de centro sin `codigo_interno` se importa como `INVALID` y no entra al
matching. Verificado con `load-canonical` en la base local y fijado por
`packages/catalog/src/domain/pilot-sim-canonical.test.ts`.
