package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
)

func countdownName(seconds int) string {
	return fmt.Sprintf("studio/Conto alla rovescia %d s.mp4", seconds)
}

// Each cut has its own zero-based MP4 timing tables and shares the final
// encoded samples of the minute-long leader. No encoder is needed in the room.
func countdownFile(dir string, seconds int) (string, error) {
	master := filepath.Join(dir, "leader.mp4")
	if seconds == 60 {
		return master, nil
	}
	path := filepath.Join(dir, fmt.Sprintf("leader-%d.mp4", seconds))
	if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
		return path, nil
	}
	data, err := studioFiles.ReadFile("media/leader-headers.zip")
	if err != nil {
		return "", err
	}
	headers, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", err
	}
	entry, err := headers.Open(strconv.Itoa(seconds))
	if err != nil {
		return "", err
	}
	defer entry.Close()
	var size uint32
	if err = binary.Read(entry, binary.BigEndian, &size); err != nil {
		return "", err
	}
	src, err := os.Open(master)
	if err != nil {
		return "", err
	}
	defer src.Close()
	if _, err = src.Seek(-int64(size), io.SeekEnd); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(dir, "leader-*.tmp")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	_, err = io.Copy(tmp, entry)
	if err == nil {
		_, err = io.CopyN(tmp, src, int64(size))
	}
	closeErr := tmp.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	if err = os.Rename(tmp.Name(), path); err != nil {
		if _, statErr := os.Stat(path); statErr != nil {
			return "", err
		}
	}
	return path, nil
}
