package main

import (
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/combridge"
	"github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

// WebView2 retains COM references to asynchronous handlers. combridge maps
// those references back to their original session even after a retry.
type controllerHandler interface{ created(int32, *shellObject) }
type messageHandler interface{ message(*shellObject) }
type navigationHandler interface{ starting(*shellObject) }
type failureHandler interface{ processFailed(*shellObject) }

func init() {
	combridge.RegisterVTable[combridge.IUnknown, controllerHandler]("{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}",
		func(this uintptr, hr int32, controller *shellObject) uintptr {
			combridge.Resolve[controllerHandler](this).created(hr, controller)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, messageHandler]("{57213f19-00e6-49fa-8e07-898ea01ecbd2}",
		func(this uintptr, _ *shellObject, args *shellObject) uintptr {
			combridge.Resolve[messageHandler](this).message(args)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, navigationHandler]("{9adbe429-f36d-432b-9ddc-f8881fbd76e3}",
		func(this uintptr, _ *shellObject, args *shellObject) uintptr {
			combridge.Resolve[navigationHandler](this).starting(args)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, failureHandler]("{79e0aea4-990b-42d9-aa1d-0fcc2e5bc7f1}",
		func(this uintptr, _ *shellObject, args *shellObject) uintptr {
			combridge.Resolve[failureHandler](this).processFailed(args)
			return 0
		})
}

func (a *regiaSession) EnvironmentCompleted(hr webviewloader.HRESULT, env *webviewloader.ICoreWebView2Environment) webviewloader.HRESULT {
	if !a.active() {
		return 0
	}
	if hr < 0 || env == nil {
		a.fail("Il motore WebView2 non è disponibile.")
		return 0
	}
	h := combridge.New[controllerHandler](a)
	defer h.Close()
	if int32((*shellObject)(unsafe.Pointer(env)).call(envCreateController, a.window.hwnd, h.Ref())) < 0 {
		a.fail("Windows non ha aperto la finestra di regia.")
	}
	return 0
}

func (a *regiaSession) created(hr int32, controller *shellObject) {
	if !a.active() {
		if controller != nil {
			controller.call(controllerClose)
		}
		return
	}
	if hr < 0 || controller == nil {
		a.fail("Impossibile inizializzare la finestra di regia.")
		return
	}
	controller.call(1) // The controller passed into the callback is borrowed.
	a.controller = controller
	if int32(controller.call(controllerGetView, uintptr(unsafe.Pointer(&a.view)))) < 0 || a.view == nil {
		a.fail("WebView2 non ha creato la pagina.")
		return
	}
	controller.call(controllerVisible, 0)
	a.resize()
	msg := combridge.New[messageHandler](a)
	defer msg.Close()
	nav := combridge.New[navigationHandler](a)
	defer nav.Close()
	fail := combridge.New[failureHandler](a)
	defer fail.Close()
	var token int64
	for _, event := range []struct {
		slot    int
		handler uintptr
	}{{viewWebMessage, msg.Ref()}, {viewNavigationStarting, nav.Ref()}, {viewProcessFailed, fail.Ref()}} {
		if int32(a.view.call(event.slot, event.handler, uintptr(unsafe.Pointer(&token)))) < 0 {
			a.fail("Impossibile collegare la finestra al server di regia.")
			return
		}
	}
	a.navigate()
}

func readCOMString(obj *shellObject, slot int) string {
	var value *uint16
	if int32(obj.call(slot, uintptr(unsafe.Pointer(&value)))) < 0 || value == nil {
		return ""
	}
	defer ole32.NewProc("CoTaskMemFree").Call(uintptr(unsafe.Pointer(value)))
	return windows.UTF16PtrToString(value)
}
func (a *regiaSession) starting(args *shellObject) {
	if !a.active() || args == nil {
		return
	}
	raw := readCOMString(args, 3) // NavigationStartingEventArgs.get_Uri
	path := a.localPath(raw)
	if _, ok := routes[path]; ok {
		a.window.target = raw
		a.window.armTimer()
	} else if path == "/static/licenze.txt" {
		a.ready("Licenze")
	} else {
		args.call(8, 1) // put_Cancel
	}
}
func (a *regiaSession) message(args *shellObject) {
	if !a.active() || args == nil {
		return
	}
	path := a.localPath(readCOMString(args, 3)) // WebMessageReceivedEventArgs.get_Source
	page, ok := routes[path]
	if !ok || path != a.localPath(a.window.target) {
		return
	}
	message := readCOMString(args, 5)
	if message == "regia-pronta" {
		a.ready(page.Title)
	} else if path == "/postazione" {
		if link := a.window.host.app.updates.externalLink(message); link != "" {
			openBrowser(link)
		}
	}
}
func (a *regiaSession) processFailed(args *shellObject) {
	if args == nil {
		return
	}
	var kind int32
	if int32(args.call(3, uintptr(unsafe.Pointer(&kind)))) >= 0 && kind <= 2 {
		a.fail("Il motore della finestra di regia ha smesso di rispondere.")
	}
}
