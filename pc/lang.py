"""lang.py - the language of Windows: French, or English for everyone else."""
import ctypes

try:
    FRENCH = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x0C
except AttributeError:      # not Windows
    FRENCH = False


def say(english, french):
    return french if FRENCH else english
