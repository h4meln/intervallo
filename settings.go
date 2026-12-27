package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
)

func readConfig(name string) (Config, error) {
	var c Config
	raw, err := os.ReadFile(name)
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(raw, &c); err != nil {
		return c, err
	}
	if c.Project.Name == "" {
		return c, errors.New("il documento non contiene un progetto")
	}
	c.Appearance.Widgets = defaultAppearance().Widgets
	// Older rooms always had a message, even when the operator never set one.
	// Keep custom text, explicit error screens and any choice saved since 0.13.3.
	if !c.CourtesySet && !c.Output.UseCourtesy && c.Output.Courtesy == "La proiezione riprenderà tra poco" {
		c.Output.Courtesy = ""
	}
	// Before 0.8 the room shared one cover across all saved shows.
	if cover := c.Appearance.Cover; cover != "" {
		if c.Project.Film != "" && c.Project.Cover == "" {
			c.Project.Cover = cover
		}
		for i := range c.Library {
			if c.Library[i].Cover == "" {
				c.Library[i].Cover = cover
			}
		}
		c.Appearance.Cover = ""
	}
	return c, nil
}
func (app *App) restoreConfig() error {
	c, err := readConfig(app.configPath)
	if err == nil {
		app.config = c
		changed := false
		for key, expiry := range c.Devices {
			if expiry != untilRevoked && validAssociation(expiry) {
				c.Devices[key] = untilRevoked
				changed = true
			}
		}
		if changed {
			return app.save(c)
		}
		return nil
	}
	if os.IsNotExist(err) {
		if _, backupErr := os.Stat(app.configPath + ".bak"); os.IsNotExist(backupErr) {
			return nil
		}
	}
	previous, backupErr := readConfig(app.configPath + ".bak")
	if backupErr != nil {
		return fmt.Errorf("Impossibile leggere il progetto salvato in %s. %w", app.configPath, err)
	}
	app.config = previous
	app.recovery = "La regia ha recuperato l’ultimo salvataggio leggibile. Verifica la proiezione selezionata prima di avviarla."
	return nil
}
func writeAtomic(name string, data []byte) error {
	temporary := name + ".tmp"
	if err := os.WriteFile(temporary, data, 0600); err != nil {
		return err
	}
	if err := os.Rename(temporary, name); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return nil
}
