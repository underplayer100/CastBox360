ENTRY(entry)
SECTIONS {
  . = BASE;
  .t : { *(.text.entry) *(.text*) }
  .r : { *(.rodata*) *(.sdata*) *(.data*) }
  .bss : { *(.bss*) *(.sbss*) }
  /DISCARD/ : { *(.comment) *(.eh_frame*) *(.note*) *(.gnu*) }
}
