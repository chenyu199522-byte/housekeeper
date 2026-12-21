/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React from 'react';
import CalendarPopover, {type DatePickerProps} from './CalendarPopover';

export default function DateTimePicker(props: Omit<DatePickerProps, 'popoverZIndex'>) {
  return <CalendarPopover {...props} kind="datetime-local"/>;
}
