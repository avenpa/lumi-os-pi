# 기기와 같은 Debian trixie 안에서: ./build.sh (SDK) 가 부른다
PKG = cairo pangocairo libdrm libcurl libpulse-simple gdk-pixbuf-2.0 libqrencode sndfile vterm
CXXFLAGS ?= -O2
CXXFLAGS += -std=c++20 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -Wno-misleading-indentation $(shell pkg-config --cflags $(PKG))
LDLIBS = $(shell pkg-config --libs $(filter-out vterm,$(PKG))) -l:libvterm.a -lpthread # libvterm 은 묶어 넣는다(기기에 패키지 하나 덜). m4a·aac(faad2, GPL)는 11-21 에 뺐다
OBJ = eyes.o ui.o apps.o media.o term.o talk.o screen.o ext.o
lumi-face: main.o $(OBJ)
	$(CXX) -s -o $@ $^ $(LDLIBS)   # -s: 심볼(함수 이름) 빼서 리버스 엔지니어링 막기. face.test 는 안 뺀다(테스트용)
lumi-demo: demo.o $(OBJ)
	$(CXX) -o $@ $^ $(LDLIBS)
face.test: face.test.o $(OBJ)
	$(CXX) -o $@ $^ $(LDLIBS)
%.o: %.cpp face.h i18n.h ui.h $(wildcard *.inc)
	$(CXX) $(CXXFLAGS) -c $<
clean:
	rm -f *.o lumi-face face.test
