// Adapter for a Windows staging tree, where a plain file carries a POSIX link target.
package main
import (
 "os"
 "encoding/json"
 "path/filepath"
 "log"
 dmg "github.com/jetbrains/go-dmg-writer"
)
func main(){
 var modes map[string]int
 data,err:=os.ReadFile(os.Args[2]); if err!=nil {log.Fatal(err)}
 if err=json.Unmarshal(data,&modes);err!=nil{log.Fatal(err)}
 for path,mode:=range modes{dmg.SourceModes[filepath.Join(os.Args[1],filepath.FromSlash(path))]=os.FileMode(mode)}
 d:=dmg.DMG{VolumeName:"Lunaria",OwnerID:dmg.OwnerIDUnset,GroupID:dmg.OwnerIDUnset,PartitionMap:true}
 if err:=d.Create(os.Args[1],os.Args[3],dmg.ModeReadOnlyCompressed);err!=nil{log.Fatal(err)}
}
