# Run inside the same Debian trixie as the device: called by ./build.sh (SDK)
PKG = cairo pangocairo libdrm libcurl libpulse-simple gdk-pixbuf-2.0 libqrencode sndfile vterm
CXXFLAGS ?= -O2
CXXFLAGS += -std=c++20 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -Wno-misleading-indentation $(shell pkg-config --cflags $(PKG))
# link libvterm statically (one less package on the device)
LDLIBS = $(shell pkg-config --libs $(filter-out vterm,$(PKG))) -l:libvterm.a -lpthread
OBJ = eyes.o ui.o apps.o media.o term.o talk.o screen.o ext.o
lumi-face: main.o $(OBJ)
# -s strips symbols to keep the binary small; face.test keeps them for debugging
	$(CXX) -s -o $@ $^ $(LDLIBS)
lumi-demo: demo.o $(OBJ)
	$(CXX) -o $@ $^ $(LDLIBS)
face.test: face.test.o $(OBJ)
	$(CXX) -o $@ $^ $(LDLIBS)
%.o: %.cpp face.h i18n.h ui.h $(wildcard *.inc)
	$(CXX) $(CXXFLAGS) -c $<
clean:
	rm -f *.o lumi-face face.test
