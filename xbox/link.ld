ENTRY(entry)
SECTIONS {
  . = 0x820c0000;
  .t : { *(.text.entry) *(.text*) *(.rodata*) *(.sdata*) *(.data*) }
  .bss : { *(.bss*) *(.sbss*) }
  /DISCARD/ : { *(.comment) *(.eh_frame*) *(.note*) *(.gnu*) }
}
