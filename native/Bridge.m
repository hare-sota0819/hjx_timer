#import <Foundation/Foundation.h>
#import <EventKit/EventKit.h>
static EKEventStore *store;
static NSDictionary *input;
static NSISO8601DateFormatter *iso;
static void output(NSDictionary *result) {
    NSData *data=[NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
    [[NSFileHandle fileHandleWithStandardOutput] writeData:data ?: [@"{}" dataUsingEncoding:NSUTF8StringEncoding]];
    exit(0);
}
static void fail(NSString *message) { output(@{@"error":message ?: @"애플 연동 오류"}); }
static NSString *str(NSString *key) { return [input[key] isKindOfClass:[NSString class]] ? input[key] : @""; }
static NSDate *date(NSString *value) {
    NSISO8601DateFormatter *f=[NSISO8601DateFormatter new];f.formatOptions=NSISO8601DateFormatWithInternetDateTime|NSISO8601DateFormatWithFractionalSeconds;
    return [f dateFromString:value] ?: [iso dateFromString:value];
}
static NSString *modified(EKCalendarItem *item) { return [iso stringFromDate:item.lastModifiedDate ?: [NSDate distantPast]]; }
static NSDictionary *metadata(void) {
    NSMutableArray *lists=[NSMutableArray new],*calendars=[NSMutableArray new];
    for(EKCalendar *c in [store calendarsForEntityType:EKEntityTypeReminder])if(c.allowsContentModifications)[lists addObject:@{@"id":c.calendarIdentifier,@"title":c.title}];
    for(EKCalendar *c in [store calendarsForEntityType:EKEntityTypeEvent])[calendars addObject:@{@"id":c.calendarIdentifier,@"title":c.title,@"writable":@(c.allowsContentModifications)}];
    return @{@"lists":lists,@"calendars":calendars};
}
static NSDictionary *reminderData(EKReminder *r) {
    NSDateComponents *d=r.dueDateComponents;NSString *due=@"";
    if(d&&d.year!=NSDateComponentUndefined&&d.month!=NSDateComponentUndefined&&d.day!=NSDateComponentUndefined)due=[NSString stringWithFormat:@"%04ld-%02ld-%02ld",(long)d.year,(long)d.month,(long)d.day];
    return @{@"id":r.calendarItemIdentifier,@"title":r.title ?: @"",@"notes":r.notes ?: @"",@"dueDate":due,@"completed":@(r.completed),@"completedAt":r.completionDate?@([r.completionDate timeIntervalSince1970]*1000):[NSNull null],@"modified":modified(r)};
}
static void run(NSString *command) {
    if([command isEqualToString:@"connect"]){
        [store requestFullAccessToRemindersWithCompletion:^(BOOL granted,NSError *error){
            if(!granted){fail(error.localizedDescription ?: @"시스템 설정에서 hjxarchive의 미리알림 접근을 허용해 주세요.");return;}
            [store requestFullAccessToEventsWithCompletion:^(BOOL events,NSError *e){if(!events)fail(e.localizedDescription ?: @"시스템 설정에서 hjxarchive의 캘린더 접근을 허용해 주세요.");else output(metadata());}];
        }];return;
    }
    if([EKEventStore authorizationStatusForEntityType:EKEntityTypeReminder]!=EKAuthorizationStatusFullAccess||[EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent]!=EKAuthorizationStatusFullAccess){fail(@"설정에서 Apple 접근 권한을 연결해 주세요.");return;}
    if([command isEqualToString:@"metadata"]){output(metadata());return;}
    if([command isEqualToString:@"reminders"]){
        EKCalendar *list=[store calendarWithIdentifier:str(@"listId")];if(!list){fail(@"미리알림 목록을 찾을 수 없어요.");return;}
        [store fetchRemindersMatchingPredicate:[store predicateForRemindersInCalendars:@[list]] completion:^(NSArray<EKReminder *> *reminders){
            if(!reminders){fail(@"미리알림을 읽지 못했어요. 잠시 후 다시 시도해 주세요.");return;}
            NSMutableArray *rows=[NSMutableArray new];for(EKReminder *r in reminders)[rows addObject:reminderData(r)];output(@{@"reminders":rows});
        }];return;
    }
    if([command isEqualToString:@"saveReminder"]){
        EKCalendar *list=[store calendarWithIdentifier:str(@"listId")];if(!list||!list.allowsContentModifications){fail(@"수정 가능한 미리알림 목록을 선택해 주세요.");return;}
        EKReminder *r;
        if(str(@"reminderId").length){EKCalendarItem *item=[store calendarItemWithIdentifier:str(@"reminderId")];if(![item isKindOfClass:EKReminder.class]){fail(@"원본 미리알림이 삭제되었어요. 로컬 업무는 그대로 보관되어 있어요.");return;}r=(EKReminder *)item;
            if(str(@"remoteModified").length&&![str(@"remoteModified") isEqualToString:modified(r)]){fail([NSString stringWithFormat:@"미리알림에서도 변경된 업무가 있어요: %@. 충돌한 변경을 확인해 주세요.",r.title]);return;}
        }else{r=[EKReminder reminderWithEventStore:store];r.calendar=list;}
        r.title=str(@"title");r.notes=str(@"notes");r.completed=[input[@"completed"] boolValue];
        if(r.completed&&[input[@"completedAt"] isKindOfClass:NSNumber.class])r.completionDate=[NSDate dateWithTimeIntervalSince1970:[input[@"completedAt"] doubleValue]/1000.0];
        NSString *due=str(@"dueDate");
        if(!due.length)r.dueDateComponents=nil;
        else{NSArray *parts=[due componentsSeparatedByString:@"-"];if(parts.count==3){NSDateComponents *d=[r.dueDateComponents copy] ?: [NSDateComponents new];d.year=[parts[0] integerValue];d.month=[parts[1] integerValue];d.day=[parts[2] integerValue];r.dueDateComponents=d;}}
        NSError *error=nil;if(![store saveReminder:r commit:YES error:&error]){fail(error.localizedDescription);return;}
        output(@{@"id":r.calendarItemIdentifier,@"modified":modified(r)});return;
    }
    if([command isEqualToString:@"events"]){
        NSDate *start=date(str(@"start")),*end=date(str(@"end"));if(!start||!end||[end compare:start]!=NSOrderedDescending){fail(@"올바른 조회 기간이 필요해요.");return;}
        NSArray *calendars=nil;if(str(@"calendarId").length){EKCalendar *c=[store calendarWithIdentifier:str(@"calendarId")];calendars=c?@[c]:@[];}
        NSArray *events=[store eventsMatchingPredicate:[store predicateForEventsWithStartDate:start endDate:end calendars:calendars]];NSMutableArray *rows=[NSMutableArray new];
        for(EKEvent *e in events)[rows addObject:@{@"id":[NSString stringWithFormat:@"%@:%f",e.calendarItemIdentifier,e.startDate.timeIntervalSince1970],@"title":e.title ?: @"일정",@"start":@(e.startDate.timeIntervalSince1970*1000),@"end":@(e.endDate.timeIntervalSince1970*1000),@"allDay":@(e.allDay),@"calendar":e.calendar.title}];
        output(@{@"events":rows});return;
    }
    if([command isEqualToString:@"saveEvent"]){
        NSDate *start=date(str(@"start")),*end=date(str(@"end"));if(!start||!end||[end compare:start]!=NSOrderedDescending){fail(@"예약 시간을 확인해 주세요.");return;}
        EKCalendar *c=str(@"calendarId").length?[store calendarWithIdentifier:str(@"calendarId")]:store.defaultCalendarForNewEvents;
        if(!c||!c.allowsContentModifications){fail(@"수정 가능한 캘린더를 선택해 주세요.");return;}
        EKEvent *e=[EKEvent eventWithEventStore:store];e.calendar=c;e.title=str(@"title");e.notes=str(@"notes");e.startDate=start;e.endDate=end;
        NSError *error=nil;if(![store saveEvent:e span:EKSpanThisEvent commit:YES error:&error]){fail(error.localizedDescription);return;}output(@{@"id":e.calendarItemIdentifier});return;
    }
    fail(@"지원하지 않는 연동 명령이에요.");
}
int main(int argc,const char *argv[]){@autoreleasepool{
    NSData *data=[[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
    input=[NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];if(![input isKindOfClass:NSDictionary.class])input=@{};
    iso=[NSISO8601DateFormatter new];iso.formatOptions=NSISO8601DateFormatWithInternetDateTime|NSISO8601DateFormatWithFractionalSeconds;store=[EKEventStore new];
    NSString *command=argc>1?[NSString stringWithUTF8String:argv[1]]:@"";
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{run(command);});
    dispatch_main();
}return 0;}
